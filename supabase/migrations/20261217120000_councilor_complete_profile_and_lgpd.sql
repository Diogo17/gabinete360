-- ============================================================================
-- FASE R3: Cadastro Completo de Vereadores, LGPD (Matrícula + CPF Cifrado),
-- Suplência Formal, Foto para Telão/Portal, Índices FK e Busca de Usuário O(1)
-- ============================================================================

-- 1. Expandir public.chamber_councilors com campos completos (dados não sensíveis/mascarados)
ALTER TABLE public.chamber_councilors
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS registration_number text,
  ADD COLUMN IF NOT EXISTS cpf_masked text,
  ADD COLUMN IF NOT EXISTS hide_cpf_lgpd boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS institutional_email text,
  ADD COLUMN IF NOT EXISTS office_room text,
  ADD COLUMN IF NOT EXISTS bio text,
  ADD COLUMN IF NOT EXISTS social_links jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS replaced_councilor_id uuid REFERENCES public.chamber_councilors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status_reason text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_chamber_councilors_legislature_reg
  ON public.chamber_councilors (legislature_id, lower(registration_number))
  WHERE registration_number IS NOT NULL AND btrim(registration_number) <> '';

CREATE INDEX IF NOT EXISTS idx_chamber_councilors_user_id
  ON public.chamber_councilors (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chamber_councilors_cabinet_org_id
  ON public.chamber_councilors (cabinet_organization_id)
  WHERE cabinet_organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chamber_councilors_workspace_id
  ON public.chamber_councilors (chamber_workspace_id)
  WHERE chamber_workspace_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chamber_councilors_replaced_id
  ON public.chamber_councilors (replaced_councilor_id)
  WHERE replaced_councilor_id IS NOT NULL;

-- 2. Cofre LGPD separado para CPF cifrado/hash (acesso restrito ao backend via service_role)
CREATE TABLE IF NOT EXISTS public.chamber_councilor_sensitive_docs (
  councilor_id uuid PRIMARY KEY REFERENCES public.chamber_councilors(id) ON DELETE CASCADE,
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  cpf_encrypted text,
  cpf_hash text,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_councilor_sensitive_docs_chamber_cpf_hash
  ON public.chamber_councilor_sensitive_docs (chamber_organization_id, cpf_hash)
  WHERE cpf_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_councilor_sensitive_docs_chamber
  ON public.chamber_councilor_sensitive_docs (chamber_organization_id);

ALTER TABLE public.chamber_councilor_sensitive_docs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chamber_councilor_sensitive_docs FROM public, anon, authenticated;
GRANT ALL ON public.chamber_councilor_sensitive_docs TO service_role;

-- 3. Dividir policies FOR ALL em INSERT/UPDATE/DELETE para evitar overlap com *_member_read
DROP POLICY IF EXISTS chamber_legislatures_manage_write ON public.chamber_legislatures;
DROP POLICY IF EXISTS chamber_legislatures_manage_insert ON public.chamber_legislatures;
DROP POLICY IF EXISTS chamber_legislatures_manage_update ON public.chamber_legislatures;
DROP POLICY IF EXISTS chamber_legislatures_manage_delete ON public.chamber_legislatures;

CREATE POLICY chamber_legislatures_manage_insert
  ON public.chamber_legislatures
  FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_chamber_governance(chamber_organization_id));

CREATE POLICY chamber_legislatures_manage_update
  ON public.chamber_legislatures
  FOR UPDATE TO authenticated
  USING (public.can_manage_chamber_governance(chamber_organization_id))
  WITH CHECK (public.can_manage_chamber_governance(chamber_organization_id));

CREATE POLICY chamber_legislatures_manage_delete
  ON public.chamber_legislatures
  FOR DELETE TO authenticated
  USING (public.can_manage_chamber_governance(chamber_organization_id));

DROP POLICY IF EXISTS chamber_councilors_manage_write ON public.chamber_councilors;
DROP POLICY IF EXISTS chamber_councilors_manage_insert ON public.chamber_councilors;
DROP POLICY IF EXISTS chamber_councilors_manage_update ON public.chamber_councilors;
DROP POLICY IF EXISTS chamber_councilors_manage_delete ON public.chamber_councilors;

CREATE POLICY chamber_councilors_manage_insert
  ON public.chamber_councilors
  FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_chamber_governance(chamber_organization_id));

CREATE POLICY chamber_councilors_manage_update
  ON public.chamber_councilors
  FOR UPDATE TO authenticated
  USING (public.can_manage_chamber_governance(chamber_organization_id))
  WITH CHECK (public.can_manage_chamber_governance(chamber_organization_id));

CREATE POLICY chamber_councilors_manage_delete
  ON public.chamber_councilors
  FOR DELETE TO authenticated
  USING (public.can_manage_chamber_governance(chamber_organization_id));

DROP POLICY IF EXISTS chamber_mesa_terms_manage_write ON public.chamber_mesa_terms;
DROP POLICY IF EXISTS chamber_mesa_terms_manage_insert ON public.chamber_mesa_terms;
DROP POLICY IF EXISTS chamber_mesa_terms_manage_update ON public.chamber_mesa_terms;
DROP POLICY IF EXISTS chamber_mesa_terms_manage_delete ON public.chamber_mesa_terms;

CREATE POLICY chamber_mesa_terms_manage_insert
  ON public.chamber_mesa_terms
  FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_chamber_governance(chamber_organization_id));

CREATE POLICY chamber_mesa_terms_manage_update
  ON public.chamber_mesa_terms
  FOR UPDATE TO authenticated
  USING (public.can_manage_chamber_governance(chamber_organization_id))
  WITH CHECK (public.can_manage_chamber_governance(chamber_organization_id));

CREATE POLICY chamber_mesa_terms_manage_delete
  ON public.chamber_mesa_terms
  FOR DELETE TO authenticated
  USING (public.can_manage_chamber_governance(chamber_organization_id));

-- 4. Busca escalável de usuário Auth por e-mail (exclusiva de service_role)
CREATE OR REPLACE FUNCTION public.find_auth_user_id_by_email(p_email text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id
  FROM auth.users u
  WHERE lower(u.email) = lower(btrim(p_email))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.find_auth_user_id_by_email(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_auth_user_id_by_email(text) TO service_role;
