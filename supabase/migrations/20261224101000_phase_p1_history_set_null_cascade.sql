-- ============================================================================
-- GABINETE DIGITAL 360° — FASE P1 (Complemento): Permitir ON DELETE SET NULL em session_id no teardown de organização
-- ============================================================================

CREATE OR REPLACE FUNCTION public.prevent_immutable_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF pg_trigger_depth() > 1
      AND TG_TABLE_NAME = 'legislative_history_events'
      AND OLD.session_id IS NOT NULL
      AND NEW.session_id IS NULL
      AND NEW.id IS NOT DISTINCT FROM OLD.id
      AND NEW.chamber_organization_id IS NOT DISTINCT FROM OLD.chamber_organization_id
      AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id
      AND NEW.entity_type IS NOT DISTINCT FROM OLD.entity_type
      AND NEW.entity_id IS NOT DISTINCT FROM OLD.entity_id
      AND NEW.action IS NOT DISTINCT FROM OLD.action
      AND NEW.summary IS NOT DISTINCT FROM OLD.summary
      AND NEW.reason IS NOT DISTINCT FROM OLD.reason
      AND NEW.before_snapshot IS NOT DISTINCT FROM OLD.before_snapshot
      AND NEW.after_snapshot IS NOT DISTINCT FROM OLD.after_snapshot
      AND NEW.metadata IS NOT DISTINCT FROM OLD.metadata
      AND NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id
      AND NEW.actor_name IS NOT DISTINCT FROM OLD.actor_name
      AND NEW.actor_role IS NOT DISTINCT FROM OLD.actor_role
      AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Registro histórico imutável (%): não é permitido alterar linhas gravadas.', TG_TABLE_NAME;
  END IF;
  IF EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.organization_id) THEN
    RAISE EXCEPTION 'Registro histórico imutável (%): não é permitido excluir linhas gravadas enquanto a organização existir.', TG_TABLE_NAME;
  END IF;
  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.prevent_immutable_history_mutation() FROM PUBLIC, anon, authenticated;
