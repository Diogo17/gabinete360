-- =====================================================================
-- 011_rls_initplan_hardening_and_control_plane_sync.sql
-- Gabinete Digital 360° — Operational & Control Plane Hardening
-- 1. Otimiza policies RLS com (select auth.uid()) e restricao TO authenticated
--    para eliminar avisos auth_rls_initplan no Performance Advisor.
-- 2. Garante GRANTS explicito para authenticated em documentos e Assinatura 360°.
-- 3. Restringe whatsapp_nodes e rls_auto_enable() contra chamadas anon/authenticated.
-- 4. Semeia demand_categories padrao e sincroniza Control Plane / admin de validacao.
-- =====================================================================

-- 1. Otimizacao RLS (select auth.uid()) e TO authenticated
drop policy if exists profiles_select_organization_or_self on public.profiles;
create policy profiles_select_organization_or_self
  on public.profiles
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1
      from public.memberships m_viewer
      join public.memberships m_target on m_viewer.organization_id = m_target.organization_id
      where m_viewer.user_id = (select auth.uid())
        and m_viewer.status = 'active'
        and m_target.user_id = profiles.user_id
        and m_target.status = 'active'
    )
  );

do $$
declare
  tbl text;
  pol text;
  col text;
begin
  -- Tabelas isoladas por organization_id direto
  for tbl, pol in values
    ('document_versions', 'document_versions_tenant_isolation'),
    ('document_approvals', 'document_approvals_tenant_isolation'),
    ('signature_policies', 'signature_policies_tenant_isolation'),
    ('signature_requests', 'signature_requests_tenant_isolation'),
    ('signature_audit_events', 'signature_audit_events_tenant_isolation'),
    ('smart_recipients', 'smart_recipients_tenant_isolation'),
    ('document_protocols', 'document_protocols_tenant_isolation')
  loop
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = tbl) then
      execute format('drop policy if exists %I on public.%I', pol, tbl);
      execute format(
        'create policy %I on public.%I for all to authenticated using (organization_id in (select m.organization_id from public.memberships m where m.user_id = (select auth.uid()) and m.status = ''active'')) with check (organization_id in (select m.organization_id from public.memberships m where m.user_id = (select auth.uid()) and m.status = ''active''))',
        pol, tbl
      );
      execute format('grant select, insert, update, delete on public.%I to authenticated', tbl);
      execute format('grant all on public.%I to service_role', tbl);
    end if;
  end loop;

  -- Grants explicitos para tabelas filhas de Assinatura 360
  foreach tbl in array array[
    'signature_participants',
    'signature_evidence',
    'signature_artifacts',
    'signature_verification_codes'
  ] loop
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = tbl) then
      execute format('grant select, insert, update, delete on public.%I to authenticated', tbl);
      execute format('grant all on public.%I to service_role', tbl);
    end if;
  end loop;

  -- Tabelas WhatsApp isoladas por gabinete_id
  for tbl, pol in values
    ('whatsapp_instances', 'tenant_isolation_whatsapp_instances'),
    ('whatsapp_contacts', 'tenant_isolation_whatsapp_contacts'),
    ('whatsapp_messages', 'tenant_isolation_whatsapp_messages'),
    ('whatsapp_outbound_queue', 'tenant_isolation_whatsapp_queue')
  loop
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = tbl) then
      execute format('drop policy if exists %I on public.%I', pol, tbl);
      execute format(
        'create policy %I on public.%I for all to authenticated using (exists (select 1 from public.memberships m where m.organization_id = %I.gabinete_id and m.user_id = (select auth.uid()) and m.status = ''active'')) with check (exists (select 1 from public.memberships m where m.organization_id = %I.gabinete_id and m.user_id = (select auth.uid()) and m.status = ''active''))',
        pol, tbl, tbl, tbl
      );
    end if;
  end loop;
end $$;

-- 2. Restricao de tabela de infraestrutura WhatsApp e funcao event-trigger interna
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'whatsapp_nodes') then
    revoke all on public.whatsapp_nodes from public, anon, authenticated;
    grant all on public.whatsapp_nodes to service_role;
  end if;

  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rls_auto_enable'
  ) then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

-- 3. Categorias padrao para organizacoes ativas sem categorias
insert into public.demand_categories (organization_id, category_key, name, icon, color, is_active, description, sla_hours)
select o.id, c.category_key, c.name, c.icon, c.color, true, c.description, c.sla_hours
from public.organizations o
cross join (
  values
    ('infraestrutura', 'Infraestrutura & Obras', 'wrench', '#0284c7', 'Pavimentação, drenagem, estradas vicinais e manutenção urbana', 96),
    ('saude', 'Saúde Pública', 'heart-pulse', '#16a34a', 'Atendimento em UBS, exames, medicamentos e transporte sanitário', 24),
    ('educacao', 'Educação & Creches', 'graduation-cap', '#7c3aed', 'Vagas escolares, transporte rural e reforma de escolas', 72),
    ('iluminacao', 'Iluminação Pública', 'lightbulb', '#d97706', 'Troca de luminárias, extensões de rede e segurança noturna', 48),
    ('zona_rural', 'Zona Rural & Agricultura', 'trees', '#15803d', 'Abastecimento hídrico, poços artesianos e apoio ao produtor', 120),
    ('assistencia', 'Assistência Social', 'hand-heart', '#dc2626', 'Programas sociais, documentação civil e vulnerabilidade', 48)
) as c(category_key, name, icon, color, description, sla_hours)
where o.status = 'active'
on conflict (organization_id, category_key) do nothing;

-- 4. Vincula usuario administrador principal no Operational Plane se presente em auth.users
do $$
declare
  v_admin_uid uuid;
begin
  select id into v_admin_uid
  from auth.users
  where email = 'diogosrodrigues92@gmail.com'
  limit 1;

  if v_admin_uid is not null then
    insert into public.profiles (user_id, display_name, institutional_role, role_title, locale)
    values (
      v_admin_uid,
      'Diogo Mota',
      'Administrador da Plataforma',
      'Super Admin & Arquiteto',
      'pt-BR'
    )
    on conflict (user_id) do nothing;

    insert into public.memberships (organization_id, user_id, role, status)
    select o.id, v_admin_uid, 'parliamentarian', 'active'
    from public.organizations o
    where o.status = 'active'
    on conflict (organization_id, user_id) do nothing;
  end if;
end $$;

-- 5. Sincroniza e inicializa Control Plane (schema control_plane) de forma idempotente
do $$
declare
  v_super_role_id uuid;
  v_admin_id uuid;
  v_pro_plan_id uuid;
  v_chamber_plan_id uuid;
  v_org record;
  v_tenant_id uuid;
  v_job_id uuid;
begin
  if not exists (select 1 from information_schema.schemata where schema_name = 'control_plane') then
    return;
  end if;

  -- Roles base
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'platform_roles') then
    insert into control_plane.platform_roles (id, role_key, name, description, is_system, status, created_at)
    select id, role_key, name, description, is_system, status, created_at
    from public.platform_roles
    on conflict (role_key) do nothing;
  end if;

  insert into control_plane.platform_roles (role_key, name, description, is_system, status)
  values
    ('super_admin', 'Super Administrador', 'Acesso irrestrito a governança e provisionamento', true, 'active'),
    ('platform_ops', 'Operações da Plataforma', 'Gestão de tenants, módulos e provisionamento', true, 'active'),
    ('platform_support', 'Suporte Nível 2', 'Solicitação e atendimento JIT auditado', true, 'active'),
    ('platform_viewer', 'Observabilidade Leitura', 'Leitura de saúde, incidentes e logs', true, 'active')
  on conflict (role_key) do nothing;

  select id into v_super_role_id from control_plane.platform_roles where role_key = 'super_admin' limit 1;

  -- Sync Admins
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'platform_admins') then
    insert into control_plane.platform_admins (id, auth_user_id, display_name, email, status, mfa_required, created_at, last_login_at, created_by)
    select id, auth_user_id, display_name, email, status, mfa_required, created_at, last_login_at, created_by
    from public.platform_admins
    on conflict (auth_user_id) do nothing;
  end if;

  if v_super_role_id is not null then
    insert into control_plane.platform_admin_role_assignments (platform_admin_id, role_id, scope_type)
    select a.id, v_super_role_id, 'global'
    from control_plane.platform_admins a
    where not exists (
      select 1 from control_plane.platform_admin_role_assignments ra
      where ra.platform_admin_id = a.id
        and ra.role_id = v_super_role_id
        and ra.revoked_at is null
    );
  end if;

  select id into v_admin_id from control_plane.platform_admins order by created_at asc limit 1;

  -- Planos oficiais
  insert into control_plane.platform_plans (plan_key, name, status, billing_period, limits)
  values
    ('basic', 'Gabinete Essencial', 'active', 'monthly', '{"description":"Para vereadores em primeiro mandato ou gabinetes individuais compactos","price_cents":49000,"max_members":5,"max_citizens":1000,"max_demands_month":200,"storage_gb":5}'::jsonb),
    ('pro', 'Gabinete Profissional', 'active', 'monthly', '{"description":"Para parlamentares com equipe expandida, IA assistiva e demandas em escala","price_cents":99000,"max_members":15,"max_citizens":10000,"max_demands_month":1000,"storage_gb":25}'::jsonb),
    ('premium', 'Gabinete Premium 360°', 'active', 'monthly', '{"description":"Solução completa para deputados estaduais/federais e atuação regional","price_cents":249000,"max_members":50,"max_citizens":50000,"max_demands_month":5000,"storage_gb":100}'::jsonb),
    ('chamber', 'Câmara Municipal Enterprise', 'active', 'monthly', '{"description":"Instância institucional para Presidência e todos os gabinetes da casa legislativa","price_cents":390000,"max_members":250,"max_citizens":250000,"max_demands_month":25000,"storage_gb":500}'::jsonb)
  on conflict (plan_key) do nothing;

  -- Modulos oficiais
  insert into control_plane.platform_modules (module_key, name, description, status, release_channel)
  values
    ('crm', 'CRM de Cidadãos', 'Base cadastral de munícipes e lideranças', 'active', 'stable'),
    ('demands', 'Demandas & Protocolos', 'Triagem, SLA e histórico auditável', 'active', 'stable'),
    ('agenda', 'Agenda Parlamentar', 'Sessões, audiências públicas e visitas', 'active', 'stable'),
    ('team', 'Equipe & RBAC', 'Delegação de tarefas e controle de acessos', 'active', 'stable'),
    ('legislative', 'Produção Legislativa', 'PLs, indicações, protocolos e Assinatura 360°', 'active', 'stable'),
    ('inspections', 'Fiscalização Parlamentar', 'Vistorias e acompanhamento de ofícios', 'active', 'stable'),
    ('participation', 'Participação Popular', 'Sugestões cidadãs e conversão em minutas', 'active', 'stable'),
    ('reports_vault', 'Cofre Restrito (Denúncias)', 'Segregação OP-05 com concessão auditada', 'active', 'stable'),
    ('whatsapp', 'Inbox WhatsApp', 'Atendimento integrado multiagente', 'active', 'stable'),
    ('assistive_ai', 'IA Assistiva', 'Triagem, minutas, legendas e atas', 'active', 'stable')
  on conflict (module_key) do nothing;

  -- Servicos monitorados
  insert into control_plane.platform_services (service_key, display_name, environment, criticality, status)
  values
    ('supabase_auth', 'Supabase Auth & MFA (AAL2)', 'production', 'critical', 'healthy'),
    ('operational_db', 'Operational Plane Postgres & RLS', 'production', 'critical', 'healthy'),
    ('control_plane_db', 'Control Plane Schema & Auditoria', 'production', 'high', 'healthy'),
    ('assinatura_360', 'Motor Assinatura 360°', 'production', 'high', 'healthy'),
    ('ai_gateway', 'IA Assistiva Legislativa', 'production', 'normal', 'healthy'),
    ('whatsapp_gateway', 'Mensageria WhatsApp Gateway', 'production', 'normal', 'healthy')
  on conflict (service_key) do nothing;

  select id into v_pro_plan_id from control_plane.platform_plans where plan_key = 'pro' limit 1;
  select id into v_chamber_plan_id from control_plane.platform_plans where plan_key = 'chamber' limit 1;

  -- Registra organizations existentes em control_plane.platform_tenants
  for v_org in
    select id, platform_tenant_id, name, slug, kind, status
    from public.organizations
  loop
    v_tenant_id := coalesce(v_org.platform_tenant_id, gen_random_uuid());

    insert into control_plane.platform_tenants (
      id, name, slug, customer_type, status, lifecycle_state,
      legal_name, external_runtime_org_id, runtime_project_ref, created_by
    ) values (
      v_tenant_id,
      v_org.name,
      v_org.slug,
      case when v_org.kind = 'chamber' then 'municipal_chamber' else 'individual_cabinet' end,
      case when v_org.status = 'active' then 'active' else 'suspended' end,
      'active',
      v_org.name,
      v_org.id,
      'efughosfkbirbjaqwyya',
      v_admin_id
    )
    on conflict (slug) do nothing;

    select id into v_tenant_id
    from control_plane.platform_tenants
    where slug = v_org.slug
    limit 1;

    if v_tenant_id is not null then
      if not exists (select 1 from control_plane.tenant_subscriptions where tenant_id = v_tenant_id) then
        insert into control_plane.tenant_subscriptions (tenant_id, plan_id, status, starts_at)
        values (
          v_tenant_id,
          case when v_org.kind = 'chamber' then v_chamber_plan_id else v_pro_plan_id end,
          'active',
          now()
        );
      end if;

      insert into control_plane.tenant_module_entitlements (tenant_id, module_id, status, starts_at, updated_by)
      select v_tenant_id, m.id, 'enabled', now(), v_admin_id
      from control_plane.platform_modules m
      on conflict (tenant_id, module_id) do nothing;

      insert into control_plane.tenant_provisioning_jobs (
        tenant_id, job_type, status, idempotency_key, requested_by, started_at, finished_at
      ) values (
        v_tenant_id, 'create', 'succeeded', 'bootstrap_' || v_org.slug, v_admin_id, now(), now()
      )
      on conflict (idempotency_key) do nothing
      returning id into v_job_id;
    end if;
  end loop;
end $$;
