-- 012_rls_owner_admin_and_control_plane_rbac.sql
-- 1) Inclui papéis 'owner' e 'admin' nas políticas RLS de edição em organizations e parliamentary_profiles.
-- 2) Popula roles, permissões granulares e matriz role_permissions no Control Plane de forma idempotente.

begin;

-- 1. Operational Plane RLS: autorizar 'owner' e 'admin' junto a 'parliamentarian' e 'chief_of_staff'
drop policy if exists organizations_update_admin on public.organizations;
create policy organizations_update_admin
  on public.organizations
  for update
  to authenticated
  using (
    exists (
      select 1 from public.memberships m
      where m.organization_id = organizations.id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
        and m.role in ('owner', 'admin', 'parliamentarian', 'chief_of_staff')
    )
  )
  with check (
    exists (
      select 1 from public.memberships m
      where m.organization_id = organizations.id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
        and m.role in ('owner', 'admin', 'parliamentarian', 'chief_of_staff')
    )
  );

drop policy if exists parliamentary_profiles_member_insert on public.parliamentary_profiles;
create policy parliamentary_profiles_member_insert
  on public.parliamentary_profiles
  for insert
  to authenticated
  with check (
    exists (
      select 1 from public.memberships m
      where m.organization_id = parliamentary_profiles.organization_id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
        and m.role in ('owner', 'admin', 'parliamentarian', 'chief_of_staff')
    )
  );

drop policy if exists parliamentary_profiles_member_update on public.parliamentary_profiles;
create policy parliamentary_profiles_member_update
  on public.parliamentary_profiles
  for update
  to authenticated
  using (
    exists (
      select 1 from public.memberships m
      where m.organization_id = parliamentary_profiles.organization_id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
        and m.role in ('owner', 'admin', 'parliamentarian', 'chief_of_staff')
    )
  )
  with check (
    exists (
      select 1 from public.memberships m
      where m.organization_id = parliamentary_profiles.organization_id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
        and m.role in ('owner', 'admin', 'parliamentarian', 'chief_of_staff')
    )
  );

drop policy if exists parliamentary_profiles_member_delete on public.parliamentary_profiles;
create policy parliamentary_profiles_member_delete
  on public.parliamentary_profiles
  for delete
  to authenticated
  using (
    exists (
      select 1 from public.memberships m
      where m.organization_id = parliamentary_profiles.organization_id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
        and m.role in ('owner', 'admin', 'parliamentarian', 'chief_of_staff')
    )
  );

-- 2. Control Plane RBAC seed idempotente (suporta schema control_plane no monoprojeto ou public no Control Plane dedicado)
do $$
declare
  cp_schema text;
begin
  if to_regclass('control_plane.platform_roles') is not null then
    cp_schema := 'control_plane';
  elsif to_regclass('public.platform_roles') is not null then
    cp_schema := 'public';
  else
    return;
  end if;

  execute format($q$
    insert into %I.platform_roles (role_key, name, description, is_system, status)
    values
      ('super_admin', 'Super Administrador', 'Acesso irrestrito a governança, segurança, settings e provisionamento', true, 'active'),
      ('platform_security_admin', 'Administrador de Segurança', 'Gestão de administradores, MFA, auditoria, suporte JIT e monitoramento', true, 'active'),
      ('platform_ops', 'Operações da Plataforma', 'Gestão completa de clientes, organizações, planos, módulos, nós e provisionamento', true, 'active'),
      ('platform_support', 'Suporte Nível 2', 'Atendimento técnico e solicitações JIT auditadas com aprovação 4-olhos', true, 'active'),
      ('platform_viewer', 'Auditor / Observabilidade', 'Leitura de auditoria administrativa, saúde dos serviços e catálogo', true, 'active')
    on conflict (role_key) do update set
      name = excluded.name,
      description = excluded.description,
      status = 'active'
  $q$, cp_schema);

  execute format($q$
    insert into %I.platform_permissions (permission_key, description, risk_level)
    values
      ('control_plane.read', 'Visualizar visão geral, indicadores e catálogo do Control Plane', 'low'),
      ('tenants.manage', 'Criar, editar, ativar, suspender, arquivar e excluir clientes/tenants', 'high'),
      ('organizations.manage', 'Criar e gerenciar organizações, workspaces, departamentos e membros', 'high'),
      ('plans.manage', 'Criar e editar planos comerciais, módulos e entitlements', 'high'),
      ('admins.manage', 'Convidar, alterar papéis, resetar MFA e remover administradores Master', 'critical'),
      ('provisioning.execute', 'Disparar, acompanhar e cancelar jobs de provisionamento', 'high'),
      ('monitoring.manage', 'Executar sondas de saúde, gerir incidentes e infraestrutura WhatsApp', 'normal'),
      ('audit.read', 'Consultar logs administrativos, eventos de segurança e filas operacionais', 'normal'),
      ('support.jit.request', 'Abrir e utilizar sessões de suporte JIT temporárias', 'high'),
      ('support.jit.approve', 'Aprovar, negar e revogar acessos JIT (regra 4-olhos)', 'critical'),
      ('settings.manage', 'Configurar parâmetros globais e diagnósticos do sistema Master', 'critical')
    on conflict (permission_key) do update set
      description = excluded.description,
      risk_level = excluded.risk_level
  $q$, cp_schema);

  execute format($q$
    insert into %I.platform_role_permissions (role_id, permission_id)
    select r.id, p.id
    from %I.platform_roles r
    cross join %I.platform_permissions p
    where r.role_key = 'super_admin'
    on conflict do nothing
  $q$, cp_schema, cp_schema, cp_schema);

  execute format($q$
    insert into %I.platform_role_permissions (role_id, permission_id)
    select r.id, p.id
    from %I.platform_roles r
    join %I.platform_permissions p on p.permission_key in (
      'control_plane.read',
      'admins.manage',
      'monitoring.manage',
      'audit.read',
      'support.jit.request',
      'support.jit.approve'
    )
    where r.role_key = 'platform_security_admin'
    on conflict do nothing
  $q$, cp_schema, cp_schema, cp_schema);

  execute format($q$
    insert into %I.platform_role_permissions (role_id, permission_id)
    select r.id, p.id
    from %I.platform_roles r
    join %I.platform_permissions p on p.permission_key in (
      'control_plane.read',
      'tenants.manage',
      'organizations.manage',
      'plans.manage',
      'provisioning.execute',
      'monitoring.manage',
      'audit.read',
      'support.jit.request'
    )
    where r.role_key = 'platform_ops'
    on conflict do nothing
  $q$, cp_schema, cp_schema, cp_schema);

  execute format($q$
    insert into %I.platform_role_permissions (role_id, permission_id)
    select r.id, p.id
    from %I.platform_roles r
    join %I.platform_permissions p on p.permission_key in (
      'control_plane.read',
      'monitoring.manage',
      'audit.read',
      'support.jit.request'
    )
    where r.role_key = 'platform_support'
    on conflict do nothing
  $q$, cp_schema, cp_schema, cp_schema);

  execute format($q$
    insert into %I.platform_role_permissions (role_id, permission_id)
    select r.id, p.id
    from %I.platform_roles r
    join %I.platform_permissions p on p.permission_key in (
      'control_plane.read',
      'audit.read'
    )
    where r.role_key = 'platform_viewer'
    on conflict do nothing
  $q$, cp_schema, cp_schema, cp_schema);
end $$;

commit;
