-- ============================================================================
-- BLOCO M4: Lookup Seguro de Domínio Personalizado por Hostname (Multi-Cidade)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.resolve_tenant_slug_by_host(p_host text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = control_plane, public, pg_temp
AS $$
  SELECT pt.slug
  FROM control_plane.tenant_domains td
  JOIN control_plane.platform_tenants pt ON pt.id = td.tenant_id
  WHERE lower(td.hostname::text) = lower(regexp_replace(trim(coalesce(p_host, '')), ':\d+$', ''))
    AND td.verification_status = 'verified'
    AND pt.status = 'active'
  ORDER BY td.is_primary DESC, td.verified_at DESC NULLS LAST
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_tenant_slug_by_host(text) FROM public;
GRANT EXECUTE ON FUNCTION public.resolve_tenant_slug_by_host(text) TO anon, authenticated, service_role;
