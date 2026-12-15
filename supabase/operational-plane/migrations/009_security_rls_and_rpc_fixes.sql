-- =====================================================================
-- 009_security_rls_and_rpc_fixes.sql
-- Gabinete Digital 360° — Operational Plane
-- Correções idempotentes de segurança, RLS e RPC:
-- 1. Corrige register_demand_transactional (demand_events.note, citizen_id,
--    priority, category_id, location_text, protocol, bloqueio de auth.uid() null)
-- 2. Habilita atualização de demandas para membros ativos do gabinete (ex.: triagem
--    de demandas vindas do portal público onde created_by IS NULL)
-- 3. Adiciona policies multi-tenant para tabelas do Assinatura 360° que estavam
--    com RLS ativo sem nenhuma policy (default-deny)
-- =====================================================================

begin;

-- 1. RPC Transacional de Demandas corrigida
create or replace function public.register_demand_transactional(
  p_org_id uuid,
  p_workspace_id uuid,
  p_title text,
  p_description text default null,
  p_classification text default 'internal',
  p_priority text default 'medium',
  p_citizen_name text default null,
  p_citizen_phone text default null,
  p_citizen_neighborhood text default null,
  p_category_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_citizen_id uuid := null;
  v_demand_id uuid;
  v_is_member boolean;
  v_valid_workspace boolean;
  v_priority text;
  v_protocol text;
begin
  v_user_id := auth.uid();

  if v_user_id is null then
    raise exception 'Não autorizado: autenticação obrigatória.'
      using errcode = '42501';
  end if;

  select exists (
    select 1 from public.memberships
    where organization_id = p_org_id
      and user_id = v_user_id
      and status = 'active'
  ) into v_is_member;

  if not v_is_member then
    raise exception 'Acesso negado: Usuário autenticado não pertence à organização especificada.'
      using errcode = '42501';
  end if;

  select exists (
    select 1 from public.workspaces
    where id = p_workspace_id
      and organization_id = p_org_id
      and status = 'active'
  ) into v_valid_workspace;

  if not v_valid_workspace then
    raise exception 'Workspace inválido para a organização especificada.'
      using errcode = '23503';
  end if;

  v_priority := case
    when lower(coalesce(p_priority, 'medium')) = 'normal' then 'medium'
    when lower(p_priority) in ('low', 'medium', 'high', 'urgent') then lower(p_priority)
    else 'medium'
  end;

  v_protocol := '#AT-' || lpad(((floor(random() * 900000) + 100000)::int)::text, 6, '0');

  if p_citizen_name is not null and trim(p_citizen_name) <> '' then
    if p_citizen_phone is not null and trim(p_citizen_phone) <> '' then
      select id into v_citizen_id
      from public.citizens
      where organization_id = p_org_id
        and phone = trim(p_citizen_phone)
      limit 1;
    end if;

    if v_citizen_id is null then
      insert into public.citizens (
        organization_id,
        name,
        phone,
        neighborhood,
        created_by
      ) values (
        p_org_id,
        trim(p_citizen_name),
        nullif(trim(p_citizen_phone), ''),
        nullif(trim(p_citizen_neighborhood), ''),
        v_user_id
      ) returning id into v_citizen_id;
    end if;
  end if;

  insert into public.demands (
    organization_id,
    workspace_id,
    created_by,
    citizen_id,
    category_id,
    title,
    description,
    status,
    classification,
    priority,
    location_text,
    protocol,
    requester_name,
    requester_phone,
    source_channel
  ) values (
    p_org_id,
    p_workspace_id,
    v_user_id,
    v_citizen_id,
    p_category_id,
    trim(p_title),
    p_description,
    'received',
    coalesce(p_classification, 'internal'),
    v_priority,
    nullif(trim(p_citizen_neighborhood), ''),
    v_protocol,
    nullif(trim(p_citizen_name), ''),
    nullif(trim(p_citizen_phone), ''),
    'internal'
  ) returning id into v_demand_id;

  insert into public.demand_events (
    organization_id,
    demand_id,
    event_type,
    from_status,
    to_status,
    actor_user_id,
    note
  ) values (
    p_org_id,
    v_demand_id,
    'created',
    null,
    'received',
    v_user_id,
    'Demanda registrada atomicamente com auditoria integrada'
  );

  return jsonb_build_object(
    'success', true,
    'id', v_demand_id,
    'demand_id', v_demand_id,
    'citizen_id', v_citizen_id,
    'organization_id', p_org_id,
    'workspace_id', p_workspace_id,
    'protocol', v_protocol,
    'priority', v_priority,
    'status', 'received'
  );
end;
$$;

revoke all on function public.register_demand_transactional from public, anon;
grant execute on function public.register_demand_transactional to authenticated;

-- 2. Permite atualização/triagem de demandas por membros ativos da mesma organização
-- (inclusive demandas originadas no Portal Público com created_by IS NULL)
drop policy if exists demands_update_team on public.demands;
create policy demands_update_team
on public.demands for update to authenticated
using (
  exists (
    select 1 from public.memberships m
    where m.organization_id = demands.organization_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  )
)
with check (
  exists (
    select 1 from public.memberships m
    where m.organization_id = demands.organization_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  )
);

-- 3. Políticas RLS para tabelas do Assinatura 360° (Migration 007)
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'signature_participants') then
    drop policy if exists "signature_participants_tenant_isolation" on public.signature_participants;
    create policy "signature_participants_tenant_isolation"
      on public.signature_participants for all to authenticated
      using (
        exists (
          select 1 from public.signature_requests sr
          join public.memberships m on m.organization_id = sr.organization_id
          where sr.id = signature_participants.signature_request_id
            and m.user_id = (select auth.uid())
            and m.status = 'active'
        )
      )
      with check (
        exists (
          select 1 from public.signature_requests sr
          join public.memberships m on m.organization_id = sr.organization_id
          where sr.id = signature_participants.signature_request_id
            and m.user_id = (select auth.uid())
            and m.status = 'active'
        )
      );
  end if;

  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'signature_evidence') then
    drop policy if exists "signature_evidence_tenant_isolation" on public.signature_evidence;
    create policy "signature_evidence_tenant_isolation"
      on public.signature_evidence for all to authenticated
      using (
        exists (
          select 1 from public.signature_requests sr
          join public.memberships m on m.organization_id = sr.organization_id
          where sr.id = signature_evidence.signature_request_id
            and m.user_id = (select auth.uid())
            and m.status = 'active'
        )
      )
      with check (
        exists (
          select 1 from public.signature_requests sr
          join public.memberships m on m.organization_id = sr.organization_id
          where sr.id = signature_evidence.signature_request_id
            and m.user_id = (select auth.uid())
            and m.status = 'active'
        )
      );
  end if;

  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'signature_artifacts') then
    drop policy if exists "signature_artifacts_tenant_isolation" on public.signature_artifacts;
    create policy "signature_artifacts_tenant_isolation"
      on public.signature_artifacts for all to authenticated
      using (
        exists (
          select 1 from public.signature_requests sr
          join public.memberships m on m.organization_id = sr.organization_id
          where sr.id = signature_artifacts.signature_request_id
            and m.user_id = (select auth.uid())
            and m.status = 'active'
        )
      )
      with check (
        exists (
          select 1 from public.signature_requests sr
          join public.memberships m on m.organization_id = sr.organization_id
          where sr.id = signature_artifacts.signature_request_id
            and m.user_id = (select auth.uid())
            and m.status = 'active'
        )
      );
  end if;

  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'signature_verification_codes') then
    drop policy if exists "signature_verification_codes_tenant_isolation" on public.signature_verification_codes;
    create policy "signature_verification_codes_tenant_isolation"
      on public.signature_verification_codes for all to authenticated
      using (
        exists (
          select 1 from public.signature_artifacts sa
          join public.signature_requests sr on sr.id = sa.signature_request_id
          join public.memberships m on m.organization_id = sr.organization_id
          where sa.id = signature_verification_codes.signature_artifact_id
            and m.user_id = (select auth.uid())
            and m.status = 'active'
        )
      )
      with check (
        exists (
          select 1 from public.signature_artifacts sa
          join public.signature_requests sr on sr.id = sa.signature_request_id
          join public.memberships m on m.organization_id = sr.organization_id
          where sa.id = signature_verification_codes.signature_artifact_id
            and m.user_id = (select auth.uid())
            and m.status = 'active'
        )
      );
  end if;
end $$;

commit;
