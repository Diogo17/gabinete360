-- =============================================================================
-- Migration: Phase R5 - Covering FK Indexes, RLS Policy Consolidation & RPC Anti-Enumeration
-- Date: 2026-12-17
-- =============================================================================

-- 1. Add covering btree indexes for all 133 unindexed foreign keys flagged by Supabase Advisor
CREATE INDEX IF NOT EXISTS idx_control_plane_incident_events_actor_admin_id ON control_plane.incident_events (actor_admin_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_incident_events_incident_id ON control_plane.incident_events (incident_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_admin_role_assignments_granted_by ON control_plane.platform_admin_role_assignments (granted_by);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_admin_role_assignments_platform_admin_id ON control_plane.platform_admin_role_assignments (platform_admin_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_admin_role_assignments_role_id ON control_plane.platform_admin_role_assignments (role_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_admin_role_assignments_tenant_id ON control_plane.platform_admin_role_assignments (tenant_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_admins_created_by ON control_plane.platform_admins (created_by);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_incidents_owner_admin_id ON control_plane.platform_incidents (owner_admin_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_incidents_tenant_id ON control_plane.platform_incidents (tenant_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_plan_modules_module_id ON control_plane.platform_plan_modules (module_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_role_permissions_permission_id ON control_plane.platform_role_permissions (permission_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_tenant_contacts_tenant_id ON control_plane.platform_tenant_contacts (tenant_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_platform_tenants_created_by ON control_plane.platform_tenants (created_by);
CREATE INDEX IF NOT EXISTS idx_control_plane_support_access_events_actor_admin_id ON control_plane.support_access_events (actor_admin_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_support_access_events_grant_id ON control_plane.support_access_events (grant_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_support_access_requests_approved_by ON control_plane.support_access_requests (approved_by);
CREATE INDEX IF NOT EXISTS idx_control_plane_support_access_requests_requested_by ON control_plane.support_access_requests (requested_by);
CREATE INDEX IF NOT EXISTS idx_control_plane_support_access_requests_tenant_id ON control_plane.support_access_requests (tenant_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_tenant_admin_invites_created_by ON control_plane.tenant_admin_invites (created_by);
CREATE INDEX IF NOT EXISTS idx_control_plane_tenant_admin_invites_tenant_id ON control_plane.tenant_admin_invites (tenant_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_tenant_domains_tenant_id ON control_plane.tenant_domains (tenant_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_tenant_module_entitlements_module_id ON control_plane.tenant_module_entitlements (module_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_tenant_module_entitlements_updated_by ON control_plane.tenant_module_entitlements (updated_by);
CREATE INDEX IF NOT EXISTS idx_control_plane_tenant_provisioning_jobs_requested_by ON control_plane.tenant_provisioning_jobs (requested_by);
CREATE INDEX IF NOT EXISTS idx_control_plane_tenant_provisioning_jobs_tenant_id ON control_plane.tenant_provisioning_jobs (tenant_id);
CREATE INDEX IF NOT EXISTS idx_control_plane_tenant_subscriptions_plan_id ON control_plane.tenant_subscriptions (plan_id);
CREATE INDEX IF NOT EXISTS idx_public_agenda_events_created_by ON public.agenda_events (created_by);
CREATE INDEX IF NOT EXISTS idx_public_agenda_events_organization_id_workspace_id ON public.agenda_events (organization_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_chamber_book_entries_agenda_item_id ON public.chamber_book_entries (agenda_item_id);
CREATE INDEX IF NOT EXISTS idx_public_chamber_book_entries_book_id ON public.chamber_book_entries (book_id);
CREATE INDEX IF NOT EXISTS idx_public_chamber_book_entries_legislative_item_id ON public.chamber_book_entries (legislative_item_id);
CREATE INDEX IF NOT EXISTS idx_public_chamber_book_entries_recorded_by ON public.chamber_book_entries (recorded_by);
CREATE INDEX IF NOT EXISTS idx_public_chamber_book_entries_session_id ON public.chamber_book_entries (session_id);
CREATE INDEX IF NOT EXISTS idx_public_chamber_book_entries_signature_request_id ON public.chamber_book_entries (signature_request_id);
CREATE INDEX IF NOT EXISTS idx_public_chamber_councilor_sensitive_docs_updated_by ON public.chamber_councilor_sensitive_docs (updated_by);
CREATE INDEX IF NOT EXISTS idx_public_chamber_legislatures_workspace_id ON public.chamber_legislatures (workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_chamber_mesa_terms_councilor_id ON public.chamber_mesa_terms (councilor_id);
CREATE INDEX IF NOT EXISTS idx_public_citizens_created_by ON public.citizens (created_by);
CREATE INDEX IF NOT EXISTS idx_public_demand_assignments_assigned_by ON public.demand_assignments (assigned_by);
CREATE INDEX IF NOT EXISTS idx_public_demand_assignments_organization_id_demand_id ON public.demand_assignments (organization_id, demand_id);
CREATE INDEX IF NOT EXISTS idx_public_demand_assignments_organization_id_membership_id ON public.demand_assignments (organization_id, membership_id);
CREATE INDEX IF NOT EXISTS idx_public_demand_attachments_organization_id_demand_id ON public.demand_attachments (organization_id, demand_id);
CREATE INDEX IF NOT EXISTS idx_public_demand_attachments_uploaded_by ON public.demand_attachments (uploaded_by);
CREATE INDEX IF NOT EXISTS idx_public_demand_events_actor_user_id ON public.demand_events (actor_user_id);
CREATE INDEX IF NOT EXISTS idx_public_demand_events_organization_id_demand_id ON public.demand_events (organization_id, demand_id);
CREATE INDEX IF NOT EXISTS idx_public_demands_organization_id_category_id ON public.demands (organization_id, category_id);
CREATE INDEX IF NOT EXISTS idx_public_demands_organization_id_citizen_id ON public.demands (organization_id, citizen_id);
CREATE INDEX IF NOT EXISTS idx_public_demands_created_by ON public.demands (created_by);
CREATE INDEX IF NOT EXISTS idx_public_document_approvals_document_id ON public.document_approvals (document_id);
CREATE INDEX IF NOT EXISTS idx_public_document_approvals_organization_id ON public.document_approvals (organization_id);
CREATE INDEX IF NOT EXISTS idx_public_document_checklists_verified_by ON public.document_checklists (verified_by);
CREATE INDEX IF NOT EXISTS idx_public_document_ingestions_chamber_organization_id ON public.document_ingestions (chamber_organization_id);
CREATE INDEX IF NOT EXISTS idx_public_document_ingestions_created_by ON public.document_ingestions (created_by);
CREATE INDEX IF NOT EXISTS idx_public_document_ingestions_legislative_item_id ON public.document_ingestions (legislative_item_id);
CREATE INDEX IF NOT EXISTS idx_public_document_protocols_document_id ON public.document_protocols (document_id);
CREATE INDEX IF NOT EXISTS idx_public_document_protocols_organization_id ON public.document_protocols (organization_id);
CREATE INDEX IF NOT EXISTS idx_public_document_protocols_recipient_id ON public.document_protocols (recipient_id);
CREATE INDEX IF NOT EXISTS idx_public_document_versions_document_id ON public.document_versions (document_id);
CREATE INDEX IF NOT EXISTS idx_public_document_versions_organization_id ON public.document_versions (organization_id);
CREATE INDEX IF NOT EXISTS idx_public_inspection_cases_created_by ON public.inspection_cases (created_by);
CREATE INDEX IF NOT EXISTS idx_public_inspection_cases_organization_id_workspace_id ON public.inspection_cases (organization_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_legislative_items_author_councilor_id ON public.legislative_items (author_councilor_id);
CREATE INDEX IF NOT EXISTS idx_public_legislative_items_created_by ON public.legislative_items (created_by);
CREATE INDEX IF NOT EXISTS idx_public_legislative_items_organization_id_workspace_id ON public.legislative_items (organization_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_norm_consolidation_proposals_created_by ON public.norm_consolidation_proposals (created_by);
CREATE INDEX IF NOT EXISTS idx_public_norm_consolidation_proposals_legislative_item_id ON public.norm_consolidation_proposals (legislative_item_id);
CREATE INDEX IF NOT EXISTS idx_public_norm_consolidation_proposals_norm_document_id ON public.norm_consolidation_proposals (norm_document_id);
CREATE INDEX IF NOT EXISTS idx_public_norm_consolidation_proposals_norm_node_id ON public.norm_consolidation_proposals (norm_node_id);
CREATE INDEX IF NOT EXISTS idx_public_norm_consolidation_proposals_published_by ON public.norm_consolidation_proposals (published_by);
CREATE INDEX IF NOT EXISTS idx_public_norm_consolidation_proposals_session_id ON public.norm_consolidation_proposals (session_id);
CREATE INDEX IF NOT EXISTS idx_public_norm_documents_created_by ON public.norm_documents (created_by);
CREATE INDEX IF NOT EXISTS idx_public_norm_documents_organization_id ON public.norm_documents (organization_id);
CREATE INDEX IF NOT EXISTS idx_public_norm_node_versions_created_by ON public.norm_node_versions (created_by);
CREATE INDEX IF NOT EXISTS idx_public_norm_node_versions_source_legislative_item_id ON public.norm_node_versions (source_legislative_item_id);
CREATE INDEX IF NOT EXISTS idx_public_parliamentary_amendments_legislative_item_id ON public.parliamentary_amendments (legislative_item_id);
CREATE INDEX IF NOT EXISTS idx_public_parliamentary_amendments_workspace_id ON public.parliamentary_amendments (workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_parliamentary_profiles_organization_id_default_workspace_id ON public.parliamentary_profiles (organization_id, default_workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_platform_admin_role_assignments_granted_by ON public.platform_admin_role_assignments (granted_by);
CREATE INDEX IF NOT EXISTS idx_public_platform_admin_role_assignments_role_id ON public.platform_admin_role_assignments (role_id);
CREATE INDEX IF NOT EXISTS idx_public_platform_admins_created_by ON public.platform_admins (created_by);
CREATE INDEX IF NOT EXISTS idx_public_plenary_agenda_items_author_councilor_id ON public.plenary_agenda_items (author_councilor_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_agenda_items_chamber_organization_id ON public.plenary_agenda_items (chamber_organization_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_agenda_items_legislative_item_id ON public.plenary_agenda_items (legislative_item_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_agenda_items_parent_agenda_item_id ON public.plenary_agenda_items (parent_agenda_item_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_attendance_chamber_organization_id ON public.plenary_attendance (chamber_organization_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_attendance_councilor_id ON public.plenary_attendance (councilor_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_mesa_candidates_agenda_item_id ON public.plenary_mesa_candidates (agenda_item_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_mesa_candidates_chamber_organization_id ON public.plenary_mesa_candidates (chamber_organization_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_mesa_candidates_councilor_id ON public.plenary_mesa_candidates (councilor_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_secret_ballots_chamber_organization_id ON public.plenary_secret_ballots (chamber_organization_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_secret_ballots_session_id ON public.plenary_secret_ballots (session_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_secret_receipts_chamber_organization_id ON public.plenary_secret_receipts (chamber_organization_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_secret_receipts_councilor_id ON public.plenary_secret_receipts (councilor_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_secret_receipts_session_id ON public.plenary_secret_receipts (session_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_sessions_active_agenda_item_id ON public.plenary_sessions (active_agenda_item_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_sessions_active_speaker_id ON public.plenary_sessions (active_speaker_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_sessions_created_by ON public.plenary_sessions (created_by);
CREATE INDEX IF NOT EXISTS idx_public_plenary_sessions_legislature_id ON public.plenary_sessions (legislature_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_sessions_presiding_councilor_id ON public.plenary_sessions (presiding_councilor_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_sessions_projected_norm_node_id ON public.plenary_sessions (projected_norm_node_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_sessions_workspace_id ON public.plenary_sessions (workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_speakers_chamber_organization_id ON public.plenary_speakers (chamber_organization_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_speakers_councilor_id ON public.plenary_speakers (councilor_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_votes_cast_by_user_id ON public.plenary_votes (cast_by_user_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_votes_chamber_organization_id ON public.plenary_votes (chamber_organization_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_votes_councilor_id ON public.plenary_votes (councilor_id);
CREATE INDEX IF NOT EXISTS idx_public_plenary_votes_session_id ON public.plenary_votes (session_id);
CREATE INDEX IF NOT EXISTS idx_public_popular_participation_organization_id_citizen_id ON public.popular_participation (organization_id, citizen_id);
CREATE INDEX IF NOT EXISTS idx_public_popular_participation_organization_id_converted_legislative_id ON public.popular_participation (organization_id, converted_legislative_id);
CREATE INDEX IF NOT EXISTS idx_public_popular_participation_organization_id_workspace_id ON public.popular_participation (organization_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_report_access_grants_granted_by ON public.report_access_grants (granted_by);
CREATE INDEX IF NOT EXISTS idx_public_report_access_grants_organization_id_report_id ON public.report_access_grants (organization_id, report_id);
CREATE INDEX IF NOT EXISTS idx_public_reports_organization_id_workspace_id ON public.reports (organization_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_artifacts_signature_request_id ON public.signature_artifacts (signature_request_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_audit_events_organization_id ON public.signature_audit_events (organization_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_audit_events_signature_request_id ON public.signature_audit_events (signature_request_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_evidence_participant_id ON public.signature_evidence (participant_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_evidence_signature_request_id ON public.signature_evidence (signature_request_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_participants_signature_request_id ON public.signature_participants (signature_request_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_policies_organization_id ON public.signature_policies (organization_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_requests_document_id ON public.signature_requests (document_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_requests_document_version_id ON public.signature_requests (document_version_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_requests_organization_id ON public.signature_requests (organization_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_requests_policy_id ON public.signature_requests (policy_id);
CREATE INDEX IF NOT EXISTS idx_public_signature_verification_codes_signature_artifact_id ON public.signature_verification_codes (signature_artifact_id);
CREATE INDEX IF NOT EXISTS idx_public_smart_recipients_organization_id ON public.smart_recipients (organization_id);
CREATE INDEX IF NOT EXISTS idx_public_task_assignments_organization_id_membership_id ON public.task_assignments (organization_id, membership_id);
CREATE INDEX IF NOT EXISTS idx_public_task_assignments_organization_id_task_id ON public.task_assignments (organization_id, task_id);
CREATE INDEX IF NOT EXISTS idx_public_tasks_created_by ON public.tasks (created_by);
CREATE INDEX IF NOT EXISTS idx_public_tasks_organization_id_demand_id ON public.tasks (organization_id, demand_id);
CREATE INDEX IF NOT EXISTS idx_public_tasks_organization_id_workspace_id ON public.tasks (organization_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_public_whatsapp_messages_instance_id ON public.whatsapp_messages (instance_id);
CREATE INDEX IF NOT EXISTS idx_public_whatsapp_outbound_queue_instance_id ON public.whatsapp_outbound_queue (instance_id);

-- 2. Resolve all 17 multiple_permissive_policies warnings cleanly
-- 2.1 public.agenda_events
DROP POLICY IF EXISTS agenda_events_all_member ON public.agenda_events;
DROP POLICY IF EXISTS agenda_events_public_read ON public.agenda_events;
CREATE POLICY agenda_events_public_anon_read
  ON public.agenda_events FOR SELECT TO anon
  USING (
    visibility = 'public'
    AND status <> 'cancelled'
    AND EXISTS (
      SELECT 1 FROM public.parliamentary_profiles pp
      WHERE pp.organization_id = agenda_events.organization_id
        AND pp.portal_enabled = true
        AND pp.status = 'active'
    )
  );
CREATE POLICY agenda_events_auth_read
  ON public.agenda_events FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = agenda_events.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
    OR (
      visibility = 'public'
      AND status <> 'cancelled'
      AND EXISTS (
        SELECT 1 FROM public.parliamentary_profiles pp
        WHERE pp.organization_id = agenda_events.organization_id
          AND pp.portal_enabled = true
          AND pp.status = 'active'
      )
    )
  );
CREATE POLICY agenda_events_member_insert
  ON public.agenda_events FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = agenda_events.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
  );
CREATE POLICY agenda_events_member_update
  ON public.agenda_events FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = agenda_events.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = agenda_events.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
  );
CREATE POLICY agenda_events_member_delete
  ON public.agenda_events FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = agenda_events.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
  );

-- 2.2 public.legislative_items
DROP POLICY IF EXISTS legislative_items_all_member ON public.legislative_items;
DROP POLICY IF EXISTS legislative_items_public_read ON public.legislative_items;
CREATE POLICY legislative_items_public_anon_read
  ON public.legislative_items FOR SELECT TO anon
  USING (
    is_public = true
    AND status <> ALL (ARRAY['draft'::text, 'archived'::text, 'cancelled'::text])
    AND EXISTS (
      SELECT 1 FROM public.parliamentary_profiles pp
      WHERE pp.organization_id = legislative_items.organization_id
        AND pp.portal_enabled = true
        AND pp.status = 'active'
    )
  );
CREATE POLICY legislative_items_auth_read
  ON public.legislative_items FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = legislative_items.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
    OR (
      is_public = true
      AND status <> ALL (ARRAY['draft'::text, 'archived'::text, 'cancelled'::text])
      AND EXISTS (
        SELECT 1 FROM public.parliamentary_profiles pp
        WHERE pp.organization_id = legislative_items.organization_id
          AND pp.portal_enabled = true
          AND pp.status = 'active'
      )
    )
  );
CREATE POLICY legislative_items_member_insert
  ON public.legislative_items FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = legislative_items.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
  );
CREATE POLICY legislative_items_member_update
  ON public.legislative_items FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = legislative_items.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = legislative_items.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
  );
CREATE POLICY legislative_items_member_delete
  ON public.legislative_items FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = legislative_items.organization_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
  );

-- 2.3 public.demands
DROP POLICY IF EXISTS demands_update_creator ON public.demands;
DROP POLICY IF EXISTS demands_insert_member ON public.demands;
DROP POLICY IF EXISTS demands_public_portal_insert ON public.demands;
CREATE POLICY demands_public_portal_anon_insert
  ON public.demands FOR INSERT TO anon
  WITH CHECK (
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
  );
CREATE POLICY demands_authenticated_insert
  ON public.demands FOR INSERT TO authenticated
  WITH CHECK (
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
  );

-- 2.4 Chamber & Plenary control tables (split FOR ALL -> INSERT/UPDATE/DELETE)
DROP POLICY IF EXISTS chamber_book_entries_write ON public.chamber_book_entries;
CREATE POLICY chamber_book_entries_insert
  ON public.chamber_book_entries FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY chamber_book_entries_update
  ON public.chamber_book_entries FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY chamber_book_entries_delete
  ON public.chamber_book_entries FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS chamber_official_books_write ON public.chamber_official_books;
CREATE POLICY chamber_official_books_insert
  ON public.chamber_official_books FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY chamber_official_books_update
  ON public.chamber_official_books FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY chamber_official_books_delete
  ON public.chamber_official_books FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS norm_consolidation_proposals_write ON public.norm_consolidation_proposals;
CREATE POLICY norm_consolidation_proposals_insert
  ON public.norm_consolidation_proposals FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY norm_consolidation_proposals_update
  ON public.norm_consolidation_proposals FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY norm_consolidation_proposals_delete
  ON public.norm_consolidation_proposals FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_agenda_write ON public.plenary_agenda_items;
CREATE POLICY plenary_agenda_insert
  ON public.plenary_agenda_items FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_agenda_update
  ON public.plenary_agenda_items FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_agenda_delete
  ON public.plenary_agenda_items FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_attendance_write ON public.plenary_attendance;
CREATE POLICY plenary_attendance_insert
  ON public.plenary_attendance FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_attendance_update
  ON public.plenary_attendance FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_attendance_delete
  ON public.plenary_attendance FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_mesa_candidates_write ON public.plenary_mesa_candidates;
CREATE POLICY plenary_mesa_candidates_insert
  ON public.plenary_mesa_candidates FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_mesa_candidates_update
  ON public.plenary_mesa_candidates FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_mesa_candidates_delete
  ON public.plenary_mesa_candidates FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_secret_receipts_write ON public.plenary_secret_receipts;
CREATE POLICY plenary_secret_receipts_insert
  ON public.plenary_secret_receipts FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_secret_receipts_update
  ON public.plenary_secret_receipts FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_secret_receipts_delete
  ON public.plenary_secret_receipts FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_sessions_write ON public.plenary_sessions;
CREATE POLICY plenary_sessions_insert
  ON public.plenary_sessions FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_sessions_update
  ON public.plenary_sessions FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_sessions_delete
  ON public.plenary_sessions FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_speakers_write ON public.plenary_speakers;
CREATE POLICY plenary_speakers_insert
  ON public.plenary_speakers FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_speakers_update
  ON public.plenary_speakers FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_speakers_delete
  ON public.plenary_speakers FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_votes_write ON public.plenary_votes;
CREATE POLICY plenary_votes_insert
  ON public.plenary_votes FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_votes_update
  ON public.plenary_votes FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
CREATE POLICY plenary_votes_delete
  ON public.plenary_votes FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

-- 2.5 Living Norms tables (split FOR ALL -> INSERT/UPDATE/DELETE)
DROP POLICY IF EXISTS norm_documents_write_auth ON public.norm_documents;
CREATE POLICY norm_documents_insert_auth
  ON public.norm_documents FOR INSERT TO authenticated
  WITH CHECK (public.can_write_norm_document(organization_id));
CREATE POLICY norm_documents_update_auth
  ON public.norm_documents FOR UPDATE TO authenticated
  USING (public.can_write_norm_document(organization_id))
  WITH CHECK (public.can_write_norm_document(organization_id));
CREATE POLICY norm_documents_delete_auth
  ON public.norm_documents FOR DELETE TO authenticated
  USING (public.can_write_norm_document(organization_id));

DROP POLICY IF EXISTS norm_nodes_write_auth ON public.norm_nodes;
CREATE POLICY norm_nodes_insert_auth
  ON public.norm_nodes FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.norm_documents d
      WHERE d.id = norm_nodes.norm_document_id
        AND public.can_write_norm_document(d.organization_id)
    )
  );
CREATE POLICY norm_nodes_update_auth
  ON public.norm_nodes FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.norm_documents d
      WHERE d.id = norm_nodes.norm_document_id
        AND public.can_write_norm_document(d.organization_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.norm_documents d
      WHERE d.id = norm_nodes.norm_document_id
        AND public.can_write_norm_document(d.organization_id)
    )
  );
CREATE POLICY norm_nodes_delete_auth
  ON public.norm_nodes FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.norm_documents d
      WHERE d.id = norm_nodes.norm_document_id
        AND public.can_write_norm_document(d.organization_id)
    )
  );

DROP POLICY IF EXISTS norm_node_versions_write_auth ON public.norm_node_versions;
CREATE POLICY norm_node_versions_insert_auth
  ON public.norm_node_versions FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.norm_nodes n
      JOIN public.norm_documents d ON d.id = n.norm_document_id
      WHERE n.id = norm_node_versions.norm_node_id
        AND public.can_write_norm_document(d.organization_id)
    )
  );
CREATE POLICY norm_node_versions_update_auth
  ON public.norm_node_versions FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.norm_nodes n
      JOIN public.norm_documents d ON d.id = n.norm_document_id
      WHERE n.id = norm_node_versions.norm_node_id
        AND public.can_write_norm_document(d.organization_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.norm_nodes n
      JOIN public.norm_documents d ON d.id = n.norm_document_id
      WHERE n.id = norm_node_versions.norm_node_id
        AND public.can_write_norm_document(d.organization_id)
    )
  );
CREATE POLICY norm_node_versions_delete_auth
  ON public.norm_node_versions FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.norm_nodes n
      JOIN public.norm_documents d ON d.id = n.norm_document_id
      WHERE n.id = norm_node_versions.norm_node_id
        AND public.can_write_norm_document(d.organization_id)
    )
  );

-- 3. Harden SECURITY DEFINER functions against caller p_user_id enumeration & initplan auth.uid()
CREATE OR REPLACE FUNCTION public.is_active_org_member(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.organization_id = p_org_id
      AND m.user_id = (SELECT auth.uid())
      AND m.status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_active_chamber_president(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid(),
  p_reference_date date DEFAULT CURRENT_DATE
)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    (COALESCE((SELECT auth.role()), '') IN ('service_role', 'supabase_admin') OR current_user IN ('postgres', 'service_role') OR p_user_id = (SELECT auth.uid()))
    AND EXISTS (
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

CREATE OR REPLACE FUNCTION public.can_write_norm_document(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p_org_id IS NULL THEN
      EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.user_id = (SELECT auth.uid())
          AND m.status = 'active'
          AND m.role IN ('president', 'chief_of_staff', 'admin', 'owner', 'legislative_clerk', 'legal_counsel')
      )
    ELSE
      public.can_manage_chamber_governance(p_org_id, (SELECT auth.uid()))
      OR EXISTS (
        SELECT 1 FROM public.organizations o
        WHERE o.id = p_org_id
          AND o.parent_chamber_org_id IS NOT NULL
          AND public.can_manage_chamber_governance(o.parent_chamber_org_id, (SELECT auth.uid()))
      )
  END;
$function$;
