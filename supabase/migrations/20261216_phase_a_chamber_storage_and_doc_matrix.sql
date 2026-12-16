-- ============================================================================
-- FASE A: Storage Privado, Matriz Documental Completa, RBAC da Câmara
-- e Vínculo de Control Plane (Câmara-Mãe <-> Vereadores)
-- ============================================================================

-- 1. Control Plane: vínculo de Câmara controladora nos tenants
ALTER TABLE control_plane.platform_tenants
  ADD COLUMN IF NOT EXISTS parent_chamber_tenant_id uuid REFERENCES control_plane.platform_tenants(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_platform_tenants_parent_chamber
  ON control_plane.platform_tenants (parent_chamber_tenant_id)
  WHERE parent_chamber_tenant_id IS NOT NULL;

UPDATE control_plane.platform_tenants
SET parent_chamber_tenant_id = '33333333-3333-4333-8333-333333330002'
WHERE id = '33333333-3333-4333-8333-333333330001'
  AND EXISTS (SELECT 1 FROM control_plane.platform_tenants WHERE id = '33333333-3333-4333-8333-333333330002');

-- 2. Storage Buckets (Privados para documentos da Câmara + cabinet-assets público para avatares)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'cabinet-assets',
    'cabinet-assets',
    true,
    10485760,
    ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'application/pdf']
  ),
  (
    'chamber-documents',
    'chamber-documents',
    false,
    52428800,
    ARRAY[
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'text/csv'
    ]
  ),
  (
    'norm-source-pdfs',
    'norm-source-pdfs',
    false,
    52428800,
    ARRAY['application/pdf']
  ),
  (
    'plenary-dossiers',
    'plenary-dossiers',
    false,
    52428800,
    ARRAY['application/pdf', 'application/json']
  ),
  (
    'signed-artifacts',
    'signed-artifacts',
    false,
    52428800,
    ARRAY['application/pdf', 'application/json']
  )
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Policies RLS em storage.objects por prefixo <organization_id>/...
CREATE OR REPLACE FUNCTION public.storage_object_belongs_to_user_org(object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
  SELECT CASE
    WHEN split_part(object_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      public.is_active_org_member(split_part(object_name, '/', 1)::uuid)
      OR EXISTS (
        SELECT 1
        FROM public.organizations child
        WHERE child.id = split_part(object_name, '/', 1)::uuid
          AND child.parent_chamber_org_id IS NOT NULL
          AND public.is_active_chamber_president(child.parent_chamber_org_id, auth.uid(), current_date)
      )
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION public.storage_object_belongs_to_user_org(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.storage_object_belongs_to_user_org(text) TO authenticated, service_role;

DO $$
BEGIN
  DROP POLICY IF EXISTS cabinet_assets_public_read ON storage.objects;
  CREATE POLICY cabinet_assets_public_read
    ON storage.objects FOR SELECT
    TO public
    USING (bucket_id = 'cabinet-assets');

  DROP POLICY IF EXISTS chamber_buckets_member_select ON storage.objects;
  CREATE POLICY chamber_buckets_member_select
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
      bucket_id IN ('chamber-documents', 'norm-source-pdfs', 'plenary-dossiers', 'signed-artifacts')
      AND public.storage_object_belongs_to_user_org(name)
    );

  DROP POLICY IF EXISTS chamber_buckets_member_insert ON storage.objects;
  CREATE POLICY chamber_buckets_member_insert
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
      bucket_id IN ('cabinet-assets', 'chamber-documents', 'norm-source-pdfs', 'plenary-dossiers', 'signed-artifacts')
      AND public.storage_object_belongs_to_user_org(name)
    );

  DROP POLICY IF EXISTS chamber_buckets_member_update ON storage.objects;
  CREATE POLICY chamber_buckets_member_update
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
      bucket_id IN ('cabinet-assets', 'chamber-documents', 'norm-source-pdfs', 'plenary-dossiers', 'signed-artifacts')
      AND public.storage_object_belongs_to_user_org(name)
    )
    WITH CHECK (
      bucket_id IN ('cabinet-assets', 'chamber-documents', 'norm-source-pdfs', 'plenary-dossiers', 'signed-artifacts')
      AND public.storage_object_belongs_to_user_org(name)
    );

  DROP POLICY IF EXISTS chamber_buckets_member_delete ON storage.objects;
  CREATE POLICY chamber_buckets_member_delete
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
      bucket_id IN ('cabinet-assets', 'chamber-documents', 'norm-source-pdfs', 'plenary-dossiers', 'signed-artifacts')
      AND public.storage_object_belongs_to_user_org(name)
    );
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Sem privilégio direto para storage.objects; aplicar via dashboard se necessário.';
END $$;

-- 3. Expandir papéis RBAC em public.memberships
ALTER TABLE public.memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
ALTER TABLE public.memberships
  ADD CONSTRAINT memberships_role_check
  CHECK (
    role IN (
      'parliamentarian',
      'chief_of_staff',
      'staff',
      'advisor',
      'intern',
      'owner',
      'admin',
      'president',
      'mesa_secretary',
      'session_operator',
      'councilor',
      'councilor_advisor',
      'legislative_clerk',
      'legal_counsel'
    )
  );

UPDATE public.memberships
SET role = 'admin'
WHERE organization_id = '11111111-1111-4111-8111-111111110002'
  AND user_id = '8438757b-871f-4eac-9b54-4a2df04a5fc4';

-- 4. Escrita controlada para Presidência & Secretaria da Câmara em chamber_*
CREATE OR REPLACE FUNCTION public.can_manage_chamber_governance(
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
        AND m.role IN ('president', 'chief_of_staff', 'admin', 'owner', 'legislative_clerk', 'session_operator')
    );
$$;

REVOKE ALL ON FUNCTION public.can_manage_chamber_governance(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_chamber_governance(uuid, uuid) TO authenticated, service_role;

GRANT INSERT, UPDATE, DELETE ON public.chamber_legislatures, public.chamber_councilors, public.chamber_mesa_terms TO authenticated;

DROP POLICY IF EXISTS chamber_legislatures_manage_write ON public.chamber_legislatures;
CREATE POLICY chamber_legislatures_manage_write
  ON public.chamber_legislatures
  FOR ALL TO authenticated
  USING (public.can_manage_chamber_governance(chamber_organization_id))
  WITH CHECK (public.can_manage_chamber_governance(chamber_organization_id));

DROP POLICY IF EXISTS chamber_councilors_manage_write ON public.chamber_councilors;
CREATE POLICY chamber_councilors_manage_write
  ON public.chamber_councilors
  FOR ALL TO authenticated
  USING (public.can_manage_chamber_governance(chamber_organization_id))
  WITH CHECK (public.can_manage_chamber_governance(chamber_organization_id));

DROP POLICY IF EXISTS chamber_mesa_terms_manage_write ON public.chamber_mesa_terms;
CREATE POLICY chamber_mesa_terms_manage_write
  ON public.chamber_mesa_terms
  FOR ALL TO authenticated
  USING (public.can_manage_chamber_governance(chamber_organization_id))
  WITH CHECK (public.can_manage_chamber_governance(chamber_organization_id));

-- 5. Expandir public.legislative_items para toda a Matriz Documental da Câmara
ALTER TABLE public.legislative_items
  DROP CONSTRAINT IF EXISTS legislative_items_type_check;

ALTER TABLE public.legislative_items
  ADD CONSTRAINT legislative_items_type_check
  CHECK (
    type IN (
      'bill_project',
      'motion',
      'indication',
      'requirement',
      'amendment',
      'decree',
      'resolution',
      'pelom',
      'bill_complementary',
      'bill_ordinary',
      'amendment_law',
      'concession_act',
      'chamber_org_act',
      'public_utility',
      'honorary_citizenship',
      'substitute',
      'subamendment',
      'popular_initiative',
      'info_request',
      'official_letter',
      'dispatch',
      'committee_opinion',
      'autograph',
      'veto_message',
      'ordinance',
      'service_order',
      'contract_agreement',
      'certificate',
      'minutes'
    )
  );

ALTER TABLE public.legislative_items
  ADD COLUMN IF NOT EXISTS document_family text NOT NULL DEFAULT 'propositura'
    CHECK (document_family IN ('propositura', 'despacho_comissao', 'ato_administrativo', 'expediente_externo')),
  ADD COLUMN IF NOT EXISTS quorum_rule text
    CHECK (quorum_rule IS NULL OR quorum_rule IN ('maioria_simples', 'maioria_absoluta', 'dois_tercos')),
  ADD COLUMN IF NOT EXISTS turns_required smallint NOT NULL DEFAULT 1
    CHECK (turns_required IN (1, 2)),
  ADD COLUMN IF NOT EXISTS author_councilor_id uuid REFERENCES public.chamber_councilors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS chamber_organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_pdf_bucket text,
  ADD COLUMN IF NOT EXISTS source_pdf_path text,
  ADD COLUMN IF NOT EXISTS source_pdf_hash text,
  ADD COLUMN IF NOT EXISTS ai_summary text,
  ADD COLUMN IF NOT EXISTS ai_extracted_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_legislative_items_chamber_family
  ON public.legislative_items (chamber_organization_id, document_family, type);

UPDATE public.legislative_items li
SET chamber_organization_id = COALESCE(o.parent_chamber_org_id, CASE WHEN o.kind = 'chamber' THEN o.id ELSE NULL END)
FROM public.organizations o
WHERE li.organization_id = o.id
  AND li.chamber_organization_id IS NULL
  AND (o.parent_chamber_org_id IS NOT NULL OR o.kind = 'chamber');

-- 6. Checklist de Anexos & Requisitos Regimentais por Documento
CREATE TABLE IF NOT EXISTS public.document_checklists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  legislative_item_id uuid NOT NULL REFERENCES public.legislative_items(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  label text NOT NULL,
  legal_basis text,
  is_required boolean NOT NULL DEFAULT true,
  is_satisfied boolean NOT NULL DEFAULT false,
  attachment_bucket text,
  attachment_path text,
  notes text,
  verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_checklists_unique_item UNIQUE (legislative_item_id, item_key)
);

CREATE INDEX IF NOT EXISTS idx_document_checklists_org_doc
  ON public.document_checklists (organization_id, legislative_item_id);

DROP TRIGGER IF EXISTS trg_document_checklists_updated_at ON public.document_checklists;
CREATE TRIGGER trg_document_checklists_updated_at
  BEFORE UPDATE ON public.document_checklists
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

ALTER TABLE public.document_checklists ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_checklists FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_checklists TO authenticated;
GRANT ALL ON public.document_checklists TO service_role;

DROP POLICY IF EXISTS document_checklists_member_all ON public.document_checklists;
CREATE POLICY document_checklists_member_all
  ON public.document_checklists
  FOR ALL TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));

-- 7. RPC de Contexto de Governança da Câmara e Comando da Presidência
CREATE OR REPLACE FUNCTION public.get_chamber_governance_context(p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_org public.organizations%ROWTYPE;
  v_chamber_id uuid;
  v_chamber public.organizations%ROWTYPE;
  v_leg public.chamber_legislatures%ROWTYPE;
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
    'active_president', v_active_pres,
    'scheduled_next_president', v_next_pres,
    'caller_is_active_president', v_is_active_pres,
    'caller_can_manage_chamber', v_can_manage
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_chamber_governance_context(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_chamber_governance_context(uuid) TO authenticated, service_role;
