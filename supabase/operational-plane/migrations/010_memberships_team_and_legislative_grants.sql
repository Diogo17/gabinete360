-- =====================================================================
-- 010_memberships_team_and_legislative_grants.sql
-- Gabinete Digital 360° — Operational Plane
-- 1. Garante colunas oficiais de role em memberships, institutional_role em profiles
--    e sla_hours/description em demand_categories (antes presentes apenas em seed).
-- 2. Permite leitura dos colegas de equipe no mesmo gabinete via função SECURITY DEFINER
--    is_active_org_member(uuid), evitando recursão infinita em RLS (42P17).
-- 3. Garante GRANTS explícitos para smart_recipients e document_protocols (Migration 007).
-- =====================================================================

begin;

alter table if exists public.memberships
  add column if not exists role text not null default 'staff';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'memberships_role_check'
  ) then
    alter table public.memberships
      add constraint memberships_role_check
      check (role in ('parliamentarian', 'chief_of_staff', 'staff', 'advisor', 'intern', 'owner', 'admin'));
  end if;
end $$;

alter table if exists public.profiles
  add column if not exists institutional_role text,
  add column if not exists role_title text;

alter table if exists public.demand_categories
  add column if not exists description text,
  add column if not exists sla_hours integer not null default 72;

create or replace function public.is_active_org_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.memberships m
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

revoke all on function public.is_active_org_member(uuid) from public, anon;
grant execute on function public.is_active_org_member(uuid) to authenticated;

drop policy if exists memberships_select_self on public.memberships;
drop policy if exists memberships_select_same_org on public.memberships;
create policy memberships_select_same_org
  on public.memberships
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_active_org_member(organization_id)
  );

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'smart_recipients') then
    grant select, insert, update, delete on public.smart_recipients to authenticated;
    grant all on public.smart_recipients to service_role;
  end if;

  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'document_protocols') then
    grant select, insert, update, delete on public.document_protocols to authenticated;
    grant all on public.document_protocols to service_role;
  end if;
end $$;

commit;
