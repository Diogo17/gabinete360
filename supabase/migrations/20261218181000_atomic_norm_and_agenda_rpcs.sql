-- =============================================================================
-- Migration: Fase 1B - RPCs Atômicas para Consolidação de Norma e Reordenação de Pauta
-- =============================================================================

CREATE OR REPLACE FUNCTION public.apply_norm_node_amendment_tx(
  p_node_id uuid,
  p_next_order integer,
  p_clean_text text,
  p_change_kind text,
  p_amending_norm_title text,
  p_amending_article_ref text,
  p_effective_date date,
  p_change_summary text,
  p_source_legislative_item_id uuid,
  p_next_status text,
  p_consolidated_markup text,
  p_last_consolidated_label text,
  p_actor_user_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_doc_id uuid;
  v_org_id uuid;
  v_version_id uuid;
  v_resolved_order integer;
BEGIN
  SELECT n.norm_document_id, d.organization_id
  INTO v_doc_id, v_org_id
  FROM public.norm_nodes n
  JOIN public.norm_documents d ON d.id = n.norm_document_id
  WHERE n.id = p_node_id
  FOR UPDATE OF n;

  IF v_doc_id IS NULL THEN
    RAISE EXCEPTION 'Dispositivo normativo não encontrado: %', p_node_id;
  END IF;

  SELECT COALESCE(MAX(version_order), 0) + 1
  INTO v_resolved_order
  FROM public.norm_node_versions
  WHERE norm_node_id = p_node_id;

  v_resolved_order := GREATEST(v_resolved_order, COALESCE(p_next_order, 1));

  INSERT INTO public.norm_node_versions (
    norm_node_id,
    version_order,
    text_content,
    change_kind,
    amending_norm_title,
    amending_article_ref,
    effective_date,
    change_summary,
    source_legislative_item_id,
    created_by
  ) VALUES (
    p_node_id,
    v_resolved_order,
    p_clean_text,
    p_change_kind,
    p_amending_norm_title,
    p_amending_article_ref,
    p_effective_date,
    p_change_summary,
    p_source_legislative_item_id,
    p_actor_user_id
  )
  RETURNING id INTO v_version_id;

  UPDATE public.norm_nodes
  SET
    status = p_next_status,
    consolidated_markup = p_consolidated_markup,
    clean_text = p_clean_text,
    last_change_date = p_effective_date,
    last_change_norm = p_amending_norm_title,
    last_change_summary = p_change_summary
  WHERE id = p_node_id;

  UPDATE public.norm_documents
  SET
    last_consolidated_label = p_last_consolidated_label,
    last_consolidated_at = p_effective_date
  WHERE id = v_doc_id;

  RETURN v_version_id;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_norm_node_amendment_tx(uuid, integer, text, text, text, text, date, text, uuid, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_norm_node_amendment_tx(uuid, integer, text, text, text, text, date, text, uuid, text, text, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reorder_plenary_agenda_items_tx(
  p_session_id uuid,
  p_ordered_ids uuid[],
  p_actor_user_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_idx integer := 1;
  v_item_id uuid;
BEGIN
  IF p_ordered_ids IS NULL OR array_length(p_ordered_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  FOREACH v_item_id IN ARRAY p_ordered_ids LOOP
    UPDATE public.plenary_agenda_items
    SET
      order_index = v_idx,
      updated_by = COALESCE(p_actor_user_id, updated_by)
    WHERE id = v_item_id
      AND session_id = p_session_id
      AND deleted_at IS NULL;
    v_idx := v_idx + 1;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.reorder_plenary_agenda_items_tx(uuid, uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_plenary_agenda_items_tx(uuid, uuid[], uuid) TO service_role;
