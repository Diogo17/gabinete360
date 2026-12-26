"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import {
  assertPasswordSecurity,
  encryptCpfWithSecret,
  hashCpfWithSecret,
  isValidBrazilianCpf,
  maskCpfLgpd,
  stripCpfDigits,
} from "@gabinete360/types";
import { cpQuery, requireVerifiedMasterContext } from "../supabase/control-plane";
import { MASTER_PERMISSIONS, logPlatformAuditEvent } from "../rbac";
import {
  deleteOperationalOrganizationCascade,
  ensureOrganizationOperationalDefaults,
  syncDefaultEntitlementsForTenant,
  syncOrganizationOperationalStatus,
} from "./provision-helpers";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEFAULT_PLANS = [
  {
    plan_key: "basic",
    name: "Gabinete Essencial",
    status: "active",
    billing_period: "monthly",
    limits: {
      description: "Para vereadores em primeiro mandato ou gabinetes individuais compactos",
      price_cents: 49000,
      max_members: 5,
      max_citizens: 1000,
      max_demands_month: 200,
      storage_gb: 5,
    },
  },
  {
    plan_key: "pro",
    name: "Gabinete Profissional",
    status: "active",
    billing_period: "monthly",
    limits: {
      description: "Para parlamentares com equipe expandida, IA assistiva e demandas em escala",
      price_cents: 99000,
      max_members: 15,
      max_citizens: 10000,
      max_demands_month: 1000,
      storage_gb: 25,
    },
  },
  {
    plan_key: "premium",
    name: "Gabinete Premium 360°",
    status: "active",
    billing_period: "monthly",
    limits: {
      description: "Solução completa para deputados estaduais/federais e atuação regional",
      price_cents: 249000,
      max_members: 50,
      max_citizens: 50000,
      max_demands_month: 5000,
      storage_gb: 100,
    },
  },
  {
    plan_key: "chamber",
    name: "Câmara Municipal Enterprise",
    status: "active",
    billing_period: "monthly",
    limits: {
      description: "Instância institucional para Presidência e todos os gabinetes da casa legislativa",
      price_cents: 390000,
      max_members: 250,
      max_citizens: 250000,
      max_demands_month: 25000,
      storage_gb: 500,
    },
  },
];

const DEFAULT_MODULES = [
  { module_key: "crm", name: "CRM de Cidadãos", description: "Base cadastral de munícipes e lideranças", status: "active", release_channel: "stable" },
  { module_key: "demands", name: "Demandas & Protocolos", description: "Triagem, SLA e histórico auditável", status: "active", release_channel: "stable" },
  { module_key: "agenda", name: "Agenda Parlamentar", description: "Sessões, audiências públicas e visitas", status: "active", release_channel: "stable" },
  { module_key: "team", name: "Equipe & RBAC", description: "Delegação de tarefas e controle de acessos", status: "active", release_channel: "stable" },
  { module_key: "legislative", name: "Produção Legislativa", description: "PLs, indicações, protocolos e Assinatura 360°", status: "active", release_channel: "stable" },
  { module_key: "inspections", name: "Fiscalização Parlamentar", description: "Vistorias e acompanhamento de ofícios", status: "active", release_channel: "stable" },
  { module_key: "participation", name: "Participação Popular", description: "Sugestões cidadãs e conversão em minutas", status: "active", release_channel: "stable" },
  { module_key: "reports_vault", name: "Cofre Restrito (Denúncias)", description: "Segregação OP-05 com concessão auditada", status: "active", release_channel: "stable" },
  { module_key: "assistive_ai", name: "IA Assistiva", description: "Triagem, minutas, legendas e atas", status: "active", release_channel: "stable" },
];

const PROVISIONING_STEP_KEYS = [
  "create_database_schema",
  "seed_core_roles",
  "configure_rls_policies",
  "allocate_modules",
  "generate_owner_invite",
  "verify_custom_domain",
] as const;

export async function getMasterOverviewData() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const dbStart = Date.now();

  const [tenantsRes, orgsRes, jobsRes, incidentsRes, subsRes, modulesRes, adminsRes] =
    await Promise.all([
      cpQuery<any[]>(adminClient, "platform_tenants", (t) =>
        t.select("*").order("created_at", { ascending: false }).limit(50)
      ),
      adminClient
        .from("organizations")
        .select("id, platform_tenant_id, name, kind, status, municipality, state"),
      cpQuery<any[]>(adminClient, "tenant_provisioning_jobs", (t) =>
        t.select("*").order("requested_at", { ascending: false }).limit(20)
      ),
      cpQuery<any[]>(adminClient, "platform_incidents", (t) =>
        t.select("*").in("status", ["open", "investigating", "mitigating"])
      ),
      cpQuery<any[]>(adminClient, "tenant_subscriptions", (t) =>
        t.select("id, tenant_id, plan_id, status").eq("status", "active")
      ),
      cpQuery<any[]>(adminClient, "platform_modules", (t) => t.select("id, module_key")),
      cpQuery<any[]>(adminClient, "platform_admins", (t) =>
        t.select("id, status").eq("status", "active")
      ),
    ]);

  const dbLatencyMs = Date.now() - dbStart;
  const tenants = tenantsRes.data ?? [];
  const orgs = (orgsRes.data ?? []) as any[];
  const jobs = jobsRes.data ?? [];
  const openIncidents = incidentsRes.data ?? [];
  const subs = subsRes.data ?? [];

  const plansRes = await cpQuery<any[]>(adminClient, "platform_plans", (t) =>
    t.select("id, plan_key, name, limits")
  );
  const planMap = new Map((plansRes.data ?? []).map((p: any) => [p.id, p]));
  const subByTenant = new Map(subs.map((s: any) => [s.tenant_id, s]));
  const orgByTenant = new Map(orgs.map((o: any) => [o.platform_tenant_id, o]));

  const { data: workspaces } = await adminClient
    .from("workspaces")
    .select("id, organization_id, status")
    .eq("status", "active");

  const wsCountByOrg = new Map<string, number>();
  for (const ws of workspaces ?? []) {
    wsCountByOrg.set(ws.organization_id, (wsCountByOrg.get(ws.organization_id) ?? 0) + 1);
  }

  const enrichedTenants = tenants.map((ten: any) => {
    const linkedOrg =
      orgByTenant.get(ten.id) ||
      orgs.find((o) => o.id === ten.external_runtime_org_id);
    const sub = subByTenant.get(ten.id);
    const plan = sub ? planMap.get(sub.plan_id) : null;
    const priceCents = Number(plan?.limits?.price_cents || 0);
    return {
      id: ten.id,
      name: ten.name,
      slug: ten.slug,
      customer_type: ten.customer_type,
      status: ten.status,
      lifecycle_state: ten.lifecycle_state,
      plan_name: plan?.name || (ten.customer_type === "municipal_chamber" ? "Enterprise 360°" : "Profissional"),
      mrr: priceCents
        ? `${new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(priceCents / 100)}/mês`
        : "Personalizado",
      workspaces_count: linkedOrg ? wsCountByOrg.get(linkedOrg.id) ?? 1 : 0,
      city:
        linkedOrg?.municipality && linkedOrg?.state
          ? `${linkedOrg.municipality} / ${linkedOrg.state}`
          : ten.runtime_project_ref || "Ambiente Compartilhado",
    };
  });

  return {
    success: true as const,
    data: {
      metrics: {
        totalTenants: tenants.length,
        activeTenants: tenants.filter((t: any) => t.status === "active").length,
        activeOrganizations: orgs.filter((o) => o.status === "active").length,
        municipalChambers: tenants.filter((t: any) => t.customer_type === "municipal_chamber").length,
        activeSubscriptions: subs.length,
        catalogModules: (modulesRes.data ?? []).length || DEFAULT_MODULES.length,
        activeAdmins: (adminsRes.data ?? []).length,
        queuedOrRunningJobs: jobs.filter((j: any) => j.status === "queued" || j.status === "running").length,
        openIncidents: openIncidents.length,
        dbLatencyMs,
      },
      tenants: enrichedTenants,
      recentJobs: jobs.slice(0, 5),
    },
  };
}

export async function listTenantsWithDetailsAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const [tenantsRes, contactsRes, domainsRes, subsRes, plansRes, orgsRes, legsRes, govCfgsRes] = await Promise.all([
    cpQuery<any[]>(adminClient, "platform_tenants", (t) =>
      t.select("*").order("created_at", { ascending: false })
    ),
    cpQuery<any[]>(adminClient, "platform_tenant_contacts", (t) => t.select("*")),
    cpQuery<any[]>(adminClient, "tenant_domains", (t) => t.select("*").order("created_at", { ascending: false })),
    cpQuery<any[]>(adminClient, "tenant_subscriptions", (t) => t.select("*")),
    cpQuery<any[]>(adminClient, "platform_plans", (t) => t.select("*")),
    adminClient
      .from("organizations")
      .select("id, name, platform_tenant_id, parent_chamber_org_id, municipality, state, kind"),
    adminClient
      .from("chamber_legislatures")
      .select("id, chamber_organization_id, name, starts_on, ends_on, total_seats, status")
      .eq("status", "active"),
    adminClient
      .from("chamber_governance_configs")
      .select("organization_id, mesa_roles_config, mesa_term_years, allow_mesa_reelection"),
  ]);

  if (tenantsRes.error) {
    return { success: false as const, error: tenantsRes.error.message };
  }

  const contactsByTenant = new Map<string, any[]>();
  for (const c of contactsRes.data ?? []) {
    const arr = contactsByTenant.get(c.tenant_id) ?? [];
    arr.push(c);
    contactsByTenant.set(c.tenant_id, arr);
  }

  const domainsByTenant = new Map<string, any[]>();
  for (const d of domainsRes.data ?? []) {
    const arr = domainsByTenant.get(d.tenant_id) ?? [];
    arr.push(d);
    domainsByTenant.set(d.tenant_id, arr);
  }

  const planById = new Map((plansRes.data ?? []).map((p: any) => [p.id, p]));
  const subByTenant = new Map((subsRes.data ?? []).map((s: any) => [s.tenant_id, s]));
  const orgRows = (orgsRes.data ?? []) as any[];
  const orgByTenant = new Map(orgRows.map((o) => [o.platform_tenant_id, o]));
  const orgById = new Map(orgRows.map((o) => [o.id, o]));
  const legByChamber = new Map(((legsRes.data ?? []) as any[]).map((l) => [l.chamber_organization_id, l]));
  const govCfgByChamber = new Map(((govCfgsRes.data ?? []) as any[]).map((g) => [g.organization_id, g]));

  const items = (tenantsRes.data ?? []).map((t: any) => {
    const sub = subByTenant.get(t.id);
    const plan = sub ? planById.get(sub.plan_id) : null;
    const org = orgByTenant.get(t.id);
    const parentChamberOrg = org?.parent_chamber_org_id
      ? orgById.get(org.parent_chamber_org_id)
      : null;
    const leg = org?.id ? legByChamber.get(org.id) : null;
    const govCfg = org?.id ? govCfgByChamber.get(org.id) : null;
    const rolesArr = Array.isArray(govCfg?.mesa_roles_config) ? govCfg.mesa_roles_config : [];
    const vice2Role = rolesArr.find((r: any) => r.key === "vice_presidente_2");
    return {
      ...t,
      city: org?.municipality || "",
      state: org?.state || "",
      parent_chamber_org_id: org?.parent_chamber_org_id || null,
      parent_chamber_name: parentChamberOrg?.name || null,
      plan_key: plan?.plan_key || (t.customer_type === "municipal_chamber" ? "chamber" : "pro"),
      subscription: sub || null,
      total_seats: leg?.total_seats ?? (t.customer_type === "municipal_chamber" ? 15 : null),
      legislature_id: leg?.id || null,
      legislature_name: leg?.name || null,
      include_vice_2: vice2Role ? vice2Role.active !== false : true,
      mesa_term_years: govCfg?.mesa_term_years ?? 2,
      allow_mesa_reelection: Boolean(govCfg?.allow_mesa_reelection),
      contacts: contactsByTenant.get(t.id) ?? [],
      domains: domainsByTenant.get(t.id) ?? [],
    };
  });

  return { success: true as const, data: items };
}

type CreateTenantInput = {
  name: string;
  slug: string;
  customer_type: "individual_cabinet" | "municipal_chamber";
  parent_chamber_org_id?: string | null;
  seat_number?: number | null;
  birth_date?: string | null;
  registration_number?: string | null;
  cpf?: string | null;
  hide_cpf_lgpd?: boolean;
  office_room?: string | null;
  legal_name?: string;
  city?: string;
  state?: string;
  plan_key?: string;
  contact_name?: string;
  contact_email?: string;
  contact_phone?: string;
  parliamentarian_name?: string;
  party?: string;
  chamber_name?: string;
  portal_enabled?: boolean;
  owner_email?: string;
  owner_name?: string;
  owner_role?: "parliamentarian" | "chief_of_staff" | "president" | "admin";
  owner_password?: string;
  total_seats?: number | null;
  legislature_name?: string | null;
  legislature_starts_on?: string | null;
  legislature_ends_on?: string | null;
  include_vice_2?: boolean;
  mesa_term_years?: 1 | 2;
  allow_mesa_reelection?: boolean;
  billing_reference?: string | null;
  subscription_ends_at?: string | null;
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateCreateTenantInput(input: CreateTenantInput) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 3 || name.length > 160) {
    return { ok: false as const, error: "Informe o nome do cliente (3 a 160 caracteres)." };
  }

  const slug = typeof input.slug === "string" ? input.slug.trim() : "";
  if (slug.length < 3 || slug.length > 80 || !/^[a-z0-9-]+$/i.test(slug)) {
    return {
      ok: false as const,
      error: "Slug deve ter de 3 a 80 caracteres e conter apenas letras, números e hífen.",
    };
  }

  if (
    input.customer_type !== "individual_cabinet" &&
    input.customer_type !== "municipal_chamber"
  ) {
    return { ok: false as const, error: "Tipo de cliente inválido." };
  }

  const legal_name = typeof input.legal_name === "string" ? input.legal_name.trim() : undefined;
  if (legal_name && legal_name.length > 180) {
    return { ok: false as const, error: "Razão social muito longa (máximo 180 caracteres)." };
  }

  const city = typeof input.city === "string" ? input.city.trim() : undefined;
  if (city && city.length > 100) {
    return { ok: false as const, error: "Cidade muito longa (máximo 100 caracteres)." };
  }

  const state = typeof input.state === "string" ? input.state.trim() : undefined;
  if (state && state.length > 4) {
    return { ok: false as const, error: "UF inválida." };
  }

  const rawPlanKey = typeof input.plan_key === "string" ? input.plan_key.trim() : "";
  const plan_key = rawPlanKey || "pro";

  const contact_name = typeof input.contact_name === "string" ? input.contact_name.trim() : undefined;
  if (contact_name && contact_name.length > 140) {
    return { ok: false as const, error: "Nome do contato muito longo (máximo 140 caracteres)." };
  }

  const contact_email =
    typeof input.contact_email === "string" ? input.contact_email.trim() : undefined;
  if (contact_email && !EMAIL_REGEX.test(contact_email)) {
    return { ok: false as const, error: "E-mail do contato inválido." };
  }

  const contact_phone =
    typeof input.contact_phone === "string" ? input.contact_phone.trim() : undefined;
  if (contact_phone && contact_phone.length > 40) {
    return { ok: false as const, error: "Telefone do contato muito longo (máximo 40 caracteres)." };
  }

  const owner_email =
    typeof input.owner_email === "string" ? input.owner_email.trim().toLowerCase() : undefined;
  if (owner_email && !EMAIL_REGEX.test(owner_email)) {
    return { ok: false as const, error: "E-mail do titular inválido." };
  }

  const owner_password =
    typeof input.owner_password === "string" ? input.owner_password : undefined;
  if (owner_password && owner_password.length < 8) {
    return { ok: false as const, error: "Senha inicial deve ter no mínimo 8 caracteres." };
  }

  if (
    input.seat_number !== undefined &&
    input.seat_number !== null &&
    (!Number.isInteger(Number(input.seat_number)) || Number(input.seat_number) < 1 || Number(input.seat_number) > 100)
  ) {
    return { ok: false as const, error: "Cadeira plenária deve ser um inteiro entre 1 e 100." };
  }

  const registration_number =
    typeof input.registration_number === "string" ? input.registration_number.trim() : undefined;
  if (registration_number && registration_number.length > 60) {
    return { ok: false as const, error: "Matrícula funcional muito longa (máximo 60 caracteres)." };
  }

  return {
    ok: true as const,
    data: {
      name,
      slug,
      customer_type: input.customer_type,
      legal_name,
      city,
      state,
      plan_key,
      contact_name,
      contact_email,
      contact_phone,
      owner_email,
    },
  };
}

async function ensurePlanIdByKey(adminClient: any, planKey: string): Promise<string | null> {
  const existing = await cpQuery<any>(adminClient, "platform_plans", (t) =>
    t.select("id").eq("plan_key", planKey).maybeSingle()
  );
  if (existing.data?.id) return existing.data.id;

  const fallbackSpec =
    DEFAULT_PLANS.find((p) => p.plan_key === planKey) ?? DEFAULT_PLANS[1]!;
  const inserted = await cpQuery<any>(adminClient, "platform_plans", (t) =>
    t
      .upsert(fallbackSpec, { onConflict: "plan_key" })
      .select("id")
      .single()
  );
  return inserted.data?.id ?? null;
}

export async function createTenantAction(input: CreateTenantInput) {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const parsed = validateCreateTenantInput(input);
  if (!parsed.ok) {
    return { success: false as const, error: parsed.error };
  }

  if (input.owner_password && input.owner_password.trim().length > 0) {
    const pwSec = await assertPasswordSecurity(input.owner_password.trim());
    if (!pwSec.ok) {
      return { success: false as const, error: pwSec.error || "Senha inicial rejeitada por política de segurança." };
    }
  }

  const { adminClient, admin } = auth.ctx;
  const cleanSlug = parsed.data.slug.toLowerCase();
  const orgKind = parsed.data.customer_type === "municipal_chamber" ? "chamber" : "individual";
  const newTenantId = randomUUID();

  let parentChamberOrg: {
    id: string;
    name: string;
    platform_tenant_id: string | null;
    municipality: string | null;
    state: string | null;
  } | null = null;

  if (orgKind === "individual") {
    const chamberOrgId = input.parent_chamber_org_id?.trim() || "";
    if (!UUID_REGEX.test(chamberOrgId)) {
      return {
        success: false as const,
        error: "Todo vereador/gabinete individual deve ser obrigatoriamente vinculado a uma Câmara Municipal.",
      };
    }
    const cleanCpf = stripCpfDigits(input.cpf);
    if (cleanCpf && !isValidBrazilianCpf(cleanCpf)) {
      return { success: false as const, error: "CPF do vereador inválido. Verifique os 11 dígitos." };
    }
    const { data: chamberRow } = await adminClient
      .from("organizations")
      .select("id, name, kind, platform_tenant_id, municipality, state")
      .eq("id", chamberOrgId)
      .maybeSingle();

    if (!chamberRow || chamberRow.kind !== "chamber") {
      return {
        success: false as const,
        error: "A Câmara Municipal informada para vínculo não foi localizada ou não é do tipo Câmara.",
      };
    }
    parentChamberOrg = chamberRow;
  }

  // 1. Cria organização + defaults operacionais (workspace, categorias e portal público)
  const cleanLegislatorName =
    input.parliamentarian_name?.trim() || parsed.data.contact_name || parsed.data.name;
  const resolvedCity = parsed.data.city || parentChamberOrg?.municipality || null;
  const resolvedState = parsed.data.state
    ? parsed.data.state.toUpperCase()
    : parentChamberOrg?.state || null;

  const { data: orgRow, error: orgErr } = await adminClient
    .from("organizations")
    .insert({
      platform_tenant_id: newTenantId,
      parent_chamber_org_id: parentChamberOrg?.id ?? null,
      name: parsed.data.name,
      slug: cleanSlug,
      kind: orgKind,
      status: "active",
      municipality: resolvedCity,
      state: resolvedState,
      parliamentarian_name: cleanLegislatorName,
    })
    .select("id")
    .single();

  if (orgErr || !orgRow) {
    return {
      success: false as const,
      error: orgErr?.message || "Não foi possível criar a organização operacional (slug duplicado?).",
    };
  }

  let createdAuthUserId: string | null = null;
  const rollbackTenantCreation = async () => {
    try {
      await cpQuery(adminClient, "tenant_module_entitlements", (t) => t.delete().eq("tenant_id", newTenantId));
      await cpQuery(adminClient, "tenant_subscriptions", (t) => t.delete().eq("tenant_id", newTenantId));
      await cpQuery(adminClient, "platform_tenants", (t) => t.delete().eq("id", newTenantId));
    } catch {}
    try {
      await deleteOperationalOrganizationCascade(adminClient, orgRow.id);
    } catch {}
    if (createdAuthUserId) {
      await adminClient.from("memberships").delete().eq("user_id", createdAuthUserId);
      await adminClient.from("profiles").delete().eq("user_id", createdAuthUserId);
      await adminClient.auth.admin.deleteUser(createdAuthUserId).catch(() => {});
    }
  };

  await ensureOrganizationOperationalDefaults(adminClient, {
    organizationId: orgRow.id,
    name: parsed.data.name,
    slug: cleanSlug,
    kind: orgKind,
    municipality: resolvedCity,
    state: resolvedState,
    parliamentarianName: cleanLegislatorName,
    party: input.party || null,
    chamberName: input.chamber_name || parentChamberOrg?.name || null,
    portalEnabled: input.portal_enabled ?? true,
    portalSlug: cleanSlug,
  });

  // Se for nova Câmara Municipal, garante Legislatura e Governança editável da Câmara
  if (orgKind === "chamber") {
    const { data: chamberWs } = await adminClient
      .from("workspaces")
      .select("id")
      .eq("organization_id", orgRow.id)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    const parsedSeats =
      input.total_seats && Number.isInteger(Number(input.total_seats)) && Number(input.total_seats) >= 5
        ? Math.min(100, Number(input.total_seats))
        : 15;
    const legName = input.legislature_name?.trim() || "Legislatura 2025–2028";
    const legStarts = input.legislature_starts_on?.trim() || "2025-01-01";
    const legEnds = input.legislature_ends_on?.trim() || "2028-12-31";
    const includeVice2 = input.include_vice_2 ?? true;
    const termYears = input.mesa_term_years === 1 ? 1 : 2;
    const allowReelection = Boolean(input.allow_mesa_reelection);

    await adminClient.from("chamber_legislatures").upsert(
      {
        chamber_organization_id: orgRow.id,
        workspace_id: chamberWs?.id ?? null,
        name: legName,
        starts_on: legStarts,
        ends_on: legEnds,
        total_seats: parsedSeats,
        status: "active",
      },
      { onConflict: "chamber_organization_id,name" }
    );

    await adminClient.from("chamber_governance_configs").upsert(
      {
        organization_id: orgRow.id,
        jurisdiction_key: cleanSlug,
        mesa_roles_config: [
          { key: "presidente", label: "Presidente da Câmara", active: true, sort_order: 1, required: true },
          {
            key: "vice_presidente_1",
            label: includeVice2 ? "1º Vice-Presidente" : "Vice-Presidente",
            active: true,
            sort_order: 2,
          },
          { key: "vice_presidente_2", label: "2º Vice-Presidente", active: includeVice2, sort_order: 3 },
          { key: "secretario_1", label: "1º Secretário", active: true, sort_order: 4 },
          { key: "secretario_2", label: "2º Secretário", active: true, sort_order: 5 },
        ],
        mesa_term_years: termYears,
        allow_mesa_reelection: allowReelection,
        lom_citation_label: resolvedCity
          ? `Lei Orgânica do Município de ${resolvedCity}`
          : "Lei Orgânica Municipal",
        ri_citation_label: `Regimento Interno — ${parsed.data.name}`,
      },
      { onConflict: "organization_id" }
    );
  }

  // 2. Registra tenant no Control Plane
  const tenantRes = await cpQuery<any>(adminClient, "platform_tenants", (t) =>
    t
      .insert({
        id: newTenantId,
        name: parsed.data.name,
        slug: cleanSlug,
        customer_type: parsed.data.customer_type,
        status: "active",
        lifecycle_state: "ready",
        legal_name: parsed.data.legal_name || parsed.data.name,
        external_runtime_org_id: orgRow.id,
        parent_chamber_tenant_id: parentChamberOrg?.platform_tenant_id ?? null,
        runtime_project_ref: process.env.NEXT_PUBLIC_SUPABASE_URL?.match(/https:\/\/([^.]+)/)?.[1] || "supabase-runtime",
        created_by: admin.id,
      })
      .select("*")
      .single()
  );

  if (tenantRes.error || !tenantRes.data) {
    await deleteOperationalOrganizationCascade(adminClient, orgRow.id);
    return {
      success: false as const,
      error: tenantRes.error?.message || "Erro ao registrar tenant no Control Plane.",
    };
  }

  // 3. Contato administrativo (constraint SQL aceita 'technical'|'administrative'|'billing'|'legal')
  if (parsed.data.contact_name) {
    await cpQuery(adminClient, "platform_tenant_contacts", (t) =>
      t.insert({
        tenant_id: newTenantId,
        contact_type: "administrative",
        name: parsed.data.contact_name,
        email: parsed.data.contact_email || null,
        phone: parsed.data.contact_phone || null,
        is_primary: true,
      })
    );
  }

  // 4. Assinatura do plano + entitlements + conta inicial do titular (opcional) + job idempotente
  const planId = await ensurePlanIdByKey(adminClient, parsed.data.plan_key);
  if (planId) {
    await cpQuery(adminClient, "tenant_subscriptions", (t) =>
      t.insert({
        tenant_id: newTenantId,
        plan_id: planId,
        status: "active",
        starts_at: new Date().toISOString(),
        ends_at: input.subscription_ends_at || null,
        billing_provider: "manual_master",
        external_billing_ref: input.billing_reference?.trim() || null,
      })
    );
  }

  await syncDefaultEntitlementsForTenant(adminClient, newTenantId, planId, admin.id);

  let resolvedOwnerUserId: string | null = null;
  let resolvedOwnerStatus: "active" | "invited" = "active";
  const ownerEmail = input.owner_email?.trim().toLowerCase();
  if (ownerEmail && EMAIL_REGEX.test(ownerEmail)) {
    const ownerName = input.owner_name?.trim() || cleanLegislatorName;
    const ownerRole =
      input.owner_role === "chief_of_staff" ||
      input.owner_role === "president" ||
      input.owner_role === "admin"
        ? input.owner_role
        : orgKind === "chamber"
          ? "admin"
          : "parliamentarian";
    const ownerPass = input.owner_password?.trim() || "";
    const { data: foundUserId } = await adminClient.rpc("find_auth_user_id_by_email", {
      p_email: ownerEmail,
    });
    let targetUserId: string | null = typeof foundUserId === "string" ? foundUserId : null;
    let memStatus: "active" | "invited" = "active";

    if (!targetUserId) {
      if (ownerPass.length >= 8) {
        const createdUser = await adminClient.auth.admin.createUser({
          email: ownerEmail,
          password: ownerPass,
          email_confirm: true,
          user_metadata: { display_name: ownerName, institutional_role: ownerRole },
        });
        targetUserId = createdUser.data?.user?.id || null;
        createdAuthUserId = targetUserId;
        memStatus = "active";
      } else {
        const invitedUser = await adminClient.auth.admin.inviteUserByEmail(ownerEmail, {
          data: { display_name: ownerName, institutional_role: ownerRole },
        });
        targetUserId = invitedUser.data?.user?.id || null;
        createdAuthUserId = targetUserId;
        memStatus = "invited";
      }
    } else if (ownerPass.length >= 8) {
      await adminClient.auth.admin.updateUserById(targetUserId, {
        password: ownerPass,
        email_confirm: true,
      });
      memStatus = "active";
    }

    if (targetUserId) {
      resolvedOwnerUserId = targetUserId;
      resolvedOwnerStatus = memStatus;
      await adminClient.from("profiles").upsert({
        user_id: targetUserId,
        display_name: ownerName,
        institutional_role: ownerRole === "chief_of_staff" ? "Chefe de Gabinete" : "Parlamentar",
        updated_at: new Date().toISOString(),
      });
      await adminClient.from("memberships").upsert(
        {
          organization_id: orgRow.id,
          user_id: targetUserId,
          role: ownerRole,
          status: memStatus,
          joined_at: memStatus === "active" ? new Date().toISOString() : null,
        },
        { onConflict: "organization_id,user_id" }
      );
      if (parentChamberOrg?.id) {
        await adminClient.from("memberships").upsert(
          {
            organization_id: parentChamberOrg.id,
            user_id: targetUserId,
            role: "councilor",
            status: memStatus,
            joined_at: memStatus === "active" ? new Date().toISOString() : null,
          },
          { onConflict: "organization_id,user_id" }
        );
      }
    }
  }

  // Se for gabinete individual, vincula automaticamente na Legislatura ativa e em chamber_councilors da Câmara
  if (parentChamberOrg?.id) {
    let { data: leg } = await adminClient
      .from("chamber_legislatures")
      .select("id")
      .eq("chamber_organization_id", parentChamberOrg.id)
      .eq("status", "active")
      .order("starts_on", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!leg?.id) {
      const { data: createdLeg } = await adminClient
        .from("chamber_legislatures")
        .insert({
          chamber_organization_id: parentChamberOrg.id,
          name: "Legislatura 2025–2028",
          starts_on: "2025-01-01",
          ends_on: "2028-12-31",
          total_seats: 15,
          status: "active",
        })
        .select("id")
        .single();
      leg = createdLeg;
    }

    if (leg?.id) {
      const cpfDigits = stripCpfDigits(input.cpf);
      const { data: councilorRow, error: councilorErr } = await adminClient
        .from("chamber_councilors")
        .insert({
          chamber_organization_id: parentChamberOrg.id,
          legislature_id: leg.id,
          cabinet_organization_id: orgRow.id,
          user_id: resolvedOwnerUserId,
          seat_number: input.seat_number && input.seat_number > 0 ? input.seat_number : null,
          full_name: (input.owner_name || cleanLegislatorName).trim(),
          parliamentary_name: cleanLegislatorName,
          party: input.party?.trim() || null,
          birth_date: input.birth_date || null,
          registration_number: input.registration_number?.trim() || null,
          cpf_masked: cpfDigits ? maskCpfLgpd(cpfDigits) : null,
          hide_cpf_lgpd: input.hide_cpf_lgpd ?? true,
          phone: parsed.data.contact_phone || null,
          institutional_email: ownerEmail || parsed.data.contact_email || null,
          office_room: input.office_room?.trim() || null,
          mandate_status: "titular",
          is_voting_active: resolvedOwnerStatus === "active",
          joined_on: "2025-01-01",
        })
        .select("id")
        .single();

      if (councilorErr || !councilorRow?.id) {
        await rollbackTenantCreation();
        const msg = (councilorErr?.message || "").toLowerCase();
        return {
          success: false as const,
          error: msg.includes("seat")
            ? "Esta cadeira já está ocupada nesta Câmara Municipal."
            : msg.includes("reg")
              ? "Esta matrícula já está vinculada a outro vereador."
              : councilorErr?.message || "Não foi possível vincular o vereador na legislatura da Câmara.",
        };
      }

      if (cpfDigits) {
        const secret =
          process.env.CPF_ENCRYPTION_SECRET ||
          process.env.SUPABASE_SERVICE_ROLE_KEY ||
          "gabinete360-dev-fallback";
        const [cpfHash, cpfEncrypted] = await Promise.all([
          hashCpfWithSecret(cpfDigits, secret),
          encryptCpfWithSecret(cpfDigits, secret),
        ]);
        const { error: cpfErr } = await adminClient
          .from("chamber_councilor_sensitive_docs")
          .upsert({
            councilor_id: councilorRow.id,
            chamber_organization_id: parentChamberOrg.id,
            cpf_hash: cpfHash,
            cpf_encrypted: cpfEncrypted,
            updated_by: admin.id,
            updated_at: new Date().toISOString(),
          });
        if (cpfErr) {
          await rollbackTenantCreation();
          return {
            success: false as const,
            error: "Este CPF já está cadastrado na Câmara Municipal selecionada.",
          };
        }
      }
    }
  }

  const jobRes = await cpQuery<any>(adminClient, "tenant_provisioning_jobs", (t) =>
    t
      .insert({
        tenant_id: newTenantId,
        job_type: "create",
        status: "succeeded",
        idempotency_key: `prov_${cleanSlug}_${newTenantId.slice(0, 8)}`,
        requested_by: admin.id,
        started_at: new Date().toISOString(),
        finished_at: new Date().toISOString(),
      })
      .select("id")
      .single()
  );

  if (jobRes.data?.id) {
    const nowIso = new Date().toISOString();
    await cpQuery(adminClient, "tenant_provisioning_steps", (t) =>
      t.insert(
        PROVISIONING_STEP_KEYS.map((stepKey) => ({
          job_id: jobRes.data.id,
          step_key: stepKey,
          status: "succeeded",
          attempt: 1,
          started_at: nowIso,
          finished_at: nowIso,
        }))
      )
    );
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.create",
    resourceType: "platform_tenants",
    resourceId: newTenantId,
    tenantId: newTenantId,
    metadata: {
      slug: cleanSlug,
      customer_type: parsed.data.customer_type,
      plan_key: parsed.data.plan_key,
    },
  });

  revalidatePath("/");
  revalidatePath("/clientes");
  revalidatePath("/organizacoes");
  revalidatePath("/provisionamento");
  return { success: true as const, data: tenantRes.data };
}

export async function updateTenantAction(
  tenantId: string,
  input: {
    name: string;
    slug: string;
    legal_name?: string;
    city?: string;
    state?: string;
    plan_key?: string;
  }
) {
  if (!UUID_REGEX.test(tenantId)) return { success: false as const, error: "Tenant inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const cleanSlug = input.slug.trim().toLowerCase();

  const upd = await cpQuery<any>(adminClient, "platform_tenants", (t) =>
    t
      .update({
        name: input.name.trim(),
        slug: cleanSlug,
        ...(input.legal_name !== undefined ? { legal_name: input.legal_name.trim() || null } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenantId)
      .select("*")
      .maybeSingle()
  );

  if (upd.error || !upd.data) {
    return { success: false as const, error: upd.error?.message || "Tenant não encontrado." };
  }

  if (upd.data.external_runtime_org_id) {
    await adminClient
      .from("organizations")
      .update({
        name: input.name.trim(),
        slug: cleanSlug,
        municipality: input.city?.trim() || null,
        state: input.state?.trim().toUpperCase() || null,
      })
      .eq("id", upd.data.external_runtime_org_id);

    await adminClient
      .from("parliamentary_profiles")
      .update({
        cabinet_name: input.name.trim(),
        portal_slug: cleanSlug,
        ...(input.city?.trim() ? { municipality: input.city.trim() } : {}),
        ...(input.state?.trim() ? { state: input.state.trim().toUpperCase() } : {}),
      })
      .eq("organization_id", upd.data.external_runtime_org_id);
  }

  if (input.plan_key) {
    const planId = await ensurePlanIdByKey(adminClient, input.plan_key);
    if (planId) {
      await cpQuery(adminClient, "tenant_subscriptions", (t) =>
        t.update({ plan_id: planId }).eq("tenant_id", tenantId).eq("status", "active")
      );
      await syncDefaultEntitlementsForTenant(adminClient, tenantId, planId, admin.id);
    }
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.update",
    resourceType: "platform_tenants",
    resourceId: tenantId,
    tenantId,
    metadata: { name: input.name.trim(), slug: cleanSlug, plan_key: input.plan_key },
  });

  revalidatePath("/clientes");
  revalidatePath("/organizacoes");
  return { success: true as const, data: upd.data };
}

export async function toggleTenantStatusAction(
  tenantId: string,
  nextStatus: "active" | "suspended"
) {
  if (!UUID_REGEX.test(tenantId)) return { success: false as const, error: "Tenant inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const upd = await cpQuery<any>(adminClient, "platform_tenants", (t) =>
    t
      .update({ status: nextStatus, updated_at: new Date().toISOString() })
      .eq("id", tenantId)
      .select("*")
      .maybeSingle()
  );

  if (upd.error || !upd.data) {
    return { success: false as const, error: upd.error?.message || "Tenant não encontrado." };
  }

  if (upd.data.external_runtime_org_id) {
    await syncOrganizationOperationalStatus(adminClient, upd.data.external_runtime_org_id, nextStatus);
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: nextStatus === "suspended" ? "tenant.suspend" : "tenant.activate",
    resourceType: "platform_tenants",
    resourceId: tenantId,
    tenantId,
    metadata: { status: nextStatus },
  });

  revalidatePath("/");
  revalidatePath("/clientes");
  return { success: true as const, data: upd.data };
}

export async function listOrganizationsTopologyAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const [orgsRes, workspacesRes, deptsRes, membershipsRes, tenantsRes, profilesRes, entRes, legRes, govCfgsRes, councilorsRes, mesaRes] = await Promise.all([
    adminClient.from("organizations").select("*").order("created_at", { ascending: false }),
    adminClient.from("workspaces").select("*").order("created_at", { ascending: true }),
    adminClient.from("departments").select("*").order("created_at", { ascending: true }),
    adminClient.from("memberships").select("organization_id, status").eq("status", "active"),
    cpQuery<any[]>(adminClient, "platform_tenants", (t) =>
      t.select("id, name, external_runtime_org_id, runtime_project_ref, lifecycle_state")
    ),
    adminClient
      .from("parliamentary_profiles")
      .select("organization_id, portal_slug, portal_enabled, party, chamber_name"),
    cpQuery<any[]>(adminClient, "tenant_module_entitlements", (t) =>
      t.select("tenant_id, status").eq("status", "enabled")
    ),
    adminClient.from("chamber_legislatures").select("*").eq("status", "active"),
    adminClient.from("chamber_governance_configs").select("*"),
    adminClient.from("chamber_councilors").select("id, chamber_organization_id, cabinet_organization_id, parliamentary_name"),
    adminClient
      .from("chamber_mesa_terms")
      .select("id, chamber_organization_id, councilor_id, biennium, mesa_role, starts_on, ends_on, status")
      .eq("mesa_role", "presidente"),
  ]);

  if (orgsRes.error) {
    return { success: false as const, error: orgsRes.error.message };
  }

  const allOrgs = (orgsRes.data ?? []) as any[];
  const orgById = new Map(allOrgs.map((o) => [o.id, o]));
  const councilorsById = new Map(((councilorsRes.data ?? []) as any[]).map((c) => [c.id, c]));
  const legByChamber = new Map(((legRes.data ?? []) as any[]).map((l) => [l.chamber_organization_id, l]));
  const govCfgByChamber = new Map(((govCfgsRes.data ?? []) as any[]).map((g) => [g.organization_id, g]));
  const councilorCountByChamber = new Map<string, number>();
  for (const c of (councilorsRes.data ?? []) as any[]) {
    councilorCountByChamber.set(
      c.chamber_organization_id,
      (councilorCountByChamber.get(c.chamber_organization_id) ?? 0) + 1
    );
  }
  const mesaByChamber = new Map<string, any[]>();
  for (const mt of (mesaRes.data ?? []) as any[]) {
    const arr = mesaByChamber.get(mt.chamber_organization_id) ?? [];
    arr.push(mt);
    mesaByChamber.set(mt.chamber_organization_id, arr);
  }

  const tenantByOrg = new Map(
    (tenantsRes.data ?? []).map((t: any) => [t.external_runtime_org_id, t])
  );
  const portalByOrg = new Map(
    ((profilesRes.data ?? []) as any[]).map((p: any) => [p.organization_id, p])
  );
  const entCountByTenant = new Map<string, number>();
  for (const e of (entRes.data ?? []) as any[]) {
    entCountByTenant.set(e.tenant_id, (entCountByTenant.get(e.tenant_id) ?? 0) + 1);
  }
  const memberCountByOrg = new Map<string, number>();
  for (const m of (membershipsRes.data ?? []) as any[]) {
    memberCountByOrg.set(m.organization_id, (memberCountByOrg.get(m.organization_id) ?? 0) + 1);
  }

  const wsByOrg = new Map<string, any[]>();
  for (const ws of (workspacesRes.data ?? []) as any[]) {
    const arr = wsByOrg.get(ws.organization_id) ?? [];
    arr.push(ws);
    wsByOrg.set(ws.organization_id, arr);
  }

  const deptByOrg = new Map<string, any[]>();
  for (const d of (deptsRes.data ?? []) as any[]) {
    const arr = deptByOrg.get(d.organization_id) ?? [];
    arr.push(d);
    deptByOrg.set(d.organization_id, arr);
  }

  const items = allOrgs.map((org) => {
    const linkedTenant = tenantByOrg.get(org.id);
    const resolvedTenantId = org.platform_tenant_id || linkedTenant?.id || null;
    const portalRow = portalByOrg.get(org.id);
    const orgWorkspaces = wsByOrg.get(org.id) ?? [];
    const orgDepartments = deptByOrg.get(org.id) ?? [];
    const totalMembers = memberCountByOrg.get(org.id) ?? 0;
    const enabledEntsCount = resolvedTenantId
      ? entCountByTenant.get(resolvedTenantId) ?? DEFAULT_MODULES.length
      : DEFAULT_MODULES.length;
    const parentChamber = org.parent_chamber_org_id ? orgById.get(org.parent_chamber_org_id) : null;
    const leg = legByChamber.get(org.id);
    const govCfg = govCfgByChamber.get(org.id);
    const vice2Entry = Array.isArray(govCfg?.mesa_roles_config)
      ? govCfg.mesa_roles_config.find((r: any) => r.key === "vice_presidente_2")
      : null;
    const mesaTerms = mesaByChamber.get(org.id) ?? [];
    const todayStr = new Date().toISOString().slice(0, 10);
    const activePresTerm = mesaTerms.find((m) => m.starts_on <= todayStr && m.ends_on >= todayStr);
    const nextPresTerm = mesaTerms.find((m) => m.starts_on > todayStr);
    const activePresCouncilor = activePresTerm ? councilorsById.get(activePresTerm.councilor_id) : null;
    const nextPresCouncilor = nextPresTerm ? councilorsById.get(nextPresTerm.councilor_id) : null;

    return {
      id: org.id,
      platformTenantId: resolvedTenantId,
      parentChamberOrgId: org.parent_chamber_org_id || null,
      parentChamberName: parentChamber?.name || null,
      legislatureId: leg?.id || null,
      legislatureName: leg?.name || null,
      legislatureStartsOn: leg?.starts_on || null,
      legislatureEndsOn: leg?.ends_on || null,
      linkedCouncilorsCount: councilorCountByChamber.get(org.id) ?? 0,
      totalSeats: leg?.total_seats ?? (org.kind === "chamber" ? 15 : null),
      includeVice2: vice2Entry ? vice2Entry.active !== false : true,
      mesaTermYears: (govCfg?.mesa_term_years as 1 | 2) || 2,
      allowMesaReelection: Boolean(govCfg?.allow_mesa_reelection),
      activePresidentName: activePresCouncilor?.parliamentary_name || null,
      scheduledNextPresidentLabel: nextPresCouncilor
        ? `${nextPresCouncilor.parliamentary_name} (${nextPresTerm.biennium} · início ${nextPresTerm.starts_on})`
        : null,
      name: org.name,
      kind: org.kind === "chamber" ? "chamber" : "individual",
      slug: String(org.slug || ""),
      city: org.municipality || "—",
      state: org.state || "BR",
      parliamentarianName: org.parliamentarian_name || "",
      description: org.description || "",
      avatarUrl: org.avatar_url || "",
      agendaSyncUrl: org.agenda_sync_url || "",
      portalSlug: portalRow?.portal_slug || String(org.slug || ""),
      portalEnabled: portalRow ? Boolean(portalRow.portal_enabled) : false,
      portalConfigured: Boolean(portalRow),
      party: portalRow?.party || "",
      status:
        org.status === "active"
          ? "active"
          : org.status === "suspended"
            ? "suspended"
            : "provisioning",
      runtimeRef: linkedTenant?.runtime_project_ref || "supabase-operational",
      cabinetsCount: orgWorkspaces.length,
      membersTotal: totalMembers,
      departments: orgDepartments.map((d: any) => ({
        id: d.id,
        workspace_id: d.workspace_id,
        name: d.name,
        kind: d.kind,
        status: d.status,
      })),
      workspaces: orgWorkspaces.map((ws) => ({
        id: ws.id,
        name: ws.name,
        kind:
          ws.kind === "committee" || ws.kind === "leadership" || ws.kind === "presidency"
            ? ws.kind
            : "cabinet",
        parliamentarian: org.parliamentarian_name || org.name,
        membersCount: totalMembers,
        activeModulesCount: enabledEntsCount,
        status: ws.status === "active" ? "active" : "setup",
      })),
    };
  });

  return {
    success: true as const,
    data: items,
    tenants: (tenantsRes.data ?? []).map((t: any) => ({ id: t.id, name: t.name })),
  };
}

export async function listPlansAndEntitlementsAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  let [plansRes, modulesRes, tenantsRes, entRes, planModulesRes] = await Promise.all([
    cpQuery<any[]>(adminClient, "platform_plans", (t) => t.select("*").order("created_at", { ascending: true })),
    cpQuery<any[]>(adminClient, "platform_modules", (t) => t.select("*").order("module_key", { ascending: true })),
    cpQuery<any[]>(adminClient, "platform_tenants", (t) => t.select("id, name, slug").order("name", { ascending: true })),
    cpQuery<any[]>(adminClient, "tenant_module_entitlements", (t) => t.select("*")),
    cpQuery<any[]>(adminClient, "platform_plan_modules", (t) => t.select("*")),
  ]);

  if ((plansRes.data ?? []).length === 0) {
    await cpQuery(adminClient, "platform_plans", (t) =>
      t.upsert(DEFAULT_PLANS, { onConflict: "plan_key" })
    );
    plansRes = await cpQuery<any[]>(adminClient, "platform_plans", (t) =>
      t.select("*").order("created_at", { ascending: true })
    );
  }

  if ((modulesRes.data ?? []).length === 0) {
    await cpQuery(adminClient, "platform_modules", (t) =>
      t.upsert(DEFAULT_MODULES, { onConflict: "module_key" })
    );
    modulesRes = await cpQuery<any[]>(adminClient, "platform_modules", (t) =>
      t.select("*").order("module_key", { ascending: true })
    );
  }

  return {
    success: true as const,
    data: {
      plans: plansRes.data ?? [],
      modules: modulesRes.data ?? [],
      tenants: tenantsRes.data ?? [],
      entitlements: entRes.data ?? [],
      planModules: planModulesRes.data ?? [],
    },
  };
}

export async function toggleTenantModuleEntitlementAction(
  tenantId: string,
  moduleId: string,
  moduleKey: string,
  enabled: boolean
) {
  if (!UUID_REGEX.test(tenantId) || !UUID_REGEX.test(moduleId)) {
    return { success: false as const, error: "Identificador de tenant ou módulo inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const existing = await cpQuery<any>(adminClient, "tenant_module_entitlements", (t) =>
    t.select("id, version").eq("tenant_id", tenantId).eq("module_id", moduleId).maybeSingle()
  );

  const nextStatus = enabled ? "enabled" : "disabled";
  const nextVersion = Number(existing.data?.version || 0) + 1;

  const mut = await cpQuery<any>(adminClient, "tenant_module_entitlements", (t) =>
    existing.data?.id
      ? t
          .update({
            status: nextStatus,
            version: nextVersion,
            updated_by: admin.id,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existing.data.id)
          .select("*")
          .single()
      : t
          .insert({
            tenant_id: tenantId,
            module_id: moduleId,
            status: nextStatus,
            version: 1,
            updated_by: admin.id,
          })
          .select("*")
          .single()
  );

  if (mut.error) {
    return { success: false as const, error: mut.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.entitlements.update",
    resourceType: "tenant_module_entitlements",
    resourceId: mut.data?.id || moduleId,
    tenantId,
    metadata: { module_key: moduleKey, enabled, version: nextVersion },
  });

  revalidatePath("/planos");
  revalidatePath("/planos-modulos");
  return { success: true as const, data: mut.data };
}

export async function listPlatformAdminsAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const [adminsRes, assignRes, rolesRes] = await Promise.all([
    cpQuery<any[]>(adminClient, "platform_admins", (t) =>
      t.select("*").order("created_at", { ascending: true })
    ),
    cpQuery<any[]>(adminClient, "platform_admin_role_assignments", (t) =>
      t.select("*").is("revoked_at", null)
    ),
    cpQuery<any[]>(adminClient, "platform_roles", (t) => t.select("*")),
  ]);

  if (adminsRes.error) {
    return { success: false as const, error: adminsRes.error.message };
  }

  const roleMap = new Map((rolesRes.data ?? []).map((r: any) => [r.id, r.role_key]));
  const assignByAdmin = new Map<string, string>();
  for (const a of assignRes.data ?? []) {
    if (!assignByAdmin.has(a.platform_admin_id)) {
      assignByAdmin.set(a.platform_admin_id, roleMap.get(a.role_id) || "platform_ops");
    }
  }

  const mfaEntries = await Promise.all(
    (adminsRes.data ?? []).map(async (item: any) => {
      if (!item.auth_user_id) return [item.id, false] as const;
      try {
        const fRes = await adminClient.auth.admin.mfa.listFactors({ userId: item.auth_user_id });
        const hasVerified = Boolean(fRes.data?.factors?.some((f) => f.status === "verified"));
        return [item.id, hasVerified] as const;
      } catch {
        return [item.id, item.status === "active"] as const;
      }
    })
  );
  const mfaMap = new Map(mfaEntries);

  const enriched = (adminsRes.data ?? []).map((item: any) => ({
    ...item,
    role: assignByAdmin.get(item.id) || "super_admin",
    mfa_enabled: mfaMap.get(item.id) ?? false,
  }));

  return { success: true as const, currentAdminId: admin.id, data: enriched };
}

export async function invitePlatformAdminAction(input: {
  displayName: string;
  email: string;
  roleKey: string;
}) {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ADMINS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const cleanEmail = input.email.trim().toLowerCase();
  const cleanName = input.displayName.trim();
  if (cleanName.length < 2 || !cleanEmail.includes("@")) {
    return { success: false as const, error: "Informe nome válido e e-mail corporativo." };
  }

  const { adminClient, admin } = auth.ctx;
  let targetAuthId: string | null = null;
  let invited = false;

  const inviteRes = await adminClient.auth.admin.inviteUserByEmail(cleanEmail, {
    data: { display_name: cleanName },
  });

  if (!inviteRes.error && inviteRes.data?.user?.id) {
    targetAuthId = inviteRes.data.user.id;
    invited = true;
  } else {
    const usersRes = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const existing = usersRes.data?.users?.find(
      (u) => (u.email || "").toLowerCase() === cleanEmail
    );
    if (!existing?.id) {
      return {
        success: false as const,
        error: inviteRes.error?.message || "Não foi possível convidar administrador no Auth.",
      };
    }
    targetAuthId = existing.id;
  }

  const nextStatus = invited ? "invited" : "active";
  const adminInsert = await cpQuery<any>(adminClient, "platform_admins", (t) =>
    t
      .upsert(
        {
          auth_user_id: targetAuthId,
          display_name: cleanName,
          email: cleanEmail,
          status: nextStatus,
          mfa_required: true,
          created_by: admin.id,
        },
        { onConflict: "auth_user_id" }
      )
      .select("*")
      .single()
  );

  if (adminInsert.error || !adminInsert.data) {
    return {
      success: false as const,
      error: adminInsert.error?.message || "Erro ao salvar operador na tabela platform_admins.",
    };
  }

  // Garante papel em platform_roles + platform_admin_role_assignments
  const roleRes = await cpQuery<any>(adminClient, "platform_roles", (t) =>
    t
      .upsert(
        { role_key: input.roleKey, name: input.roleKey, is_system: true, status: "active" },
        { onConflict: "role_key" }
      )
      .select("id")
      .single()
  );
  if (roleRes.data?.id) {
    await cpQuery(adminClient, "platform_admin_role_assignments", (t) =>
      t.insert({
        platform_admin_id: adminInsert.data.id,
        role_id: roleRes.data.id,
        scope_type: "global",
        granted_by: admin.id,
      })
    );
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "admin.invite",
    resourceType: "platform_admins",
    resourceId: adminInsert.data.id,
    metadata: { email: cleanEmail, role: input.roleKey, status: nextStatus },
  });

  revalidatePath("/administradores");
  return { success: true as const, data: adminInsert.data };
}

export async function updatePlatformAdminAction(
  adminId: string,
  input: { displayName?: string; status?: "active" | "suspended" | "revoked" }
) {
  if (!UUID_REGEX.test(adminId)) return { success: false as const, error: "ID de operador inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ADMINS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  if (adminId === admin.id && input.status && input.status !== "active") {
    return {
      success: false as const,
      error: "Bloqueado: um operador não pode suspender ou revogar o próprio acesso.",
    };
  }

  const upd = await cpQuery<any>(adminClient, "platform_admins", (t) =>
    t
      .update({
        ...(input.displayName ? { display_name: input.displayName.trim() } : {}),
        ...(input.status ? { status: input.status } : {}),
      })
      .eq("id", adminId)
      .select("*")
      .maybeSingle()
  );

  if (upd.error || !upd.data) {
    return { success: false as const, error: upd.error?.message || "Operador não localizado." };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "admin.update",
    resourceType: "platform_admins",
    resourceId: adminId,
    metadata: input,
  });

  revalidatePath("/administradores");
  return { success: true as const, data: upd.data };
}

export async function listProvisioningJobsAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const [jobsRes, stepsRes, tenantsRes] = await Promise.all([
    cpQuery<any[]>(adminClient, "tenant_provisioning_jobs", (t) =>
      t.select("*").order("requested_at", { ascending: false }).limit(50)
    ),
    cpQuery<any[]>(adminClient, "tenant_provisioning_steps", (t) =>
      t.select("*").order("started_at", { ascending: true })
    ),
    cpQuery<any[]>(adminClient, "platform_tenants", (t) =>
      t.select("id, name, slug, customer_type, lifecycle_state")
    ),
  ]);

  if (jobsRes.error) {
    return { success: false as const, error: jobsRes.error.message };
  }

  const tenantMap = new Map((tenantsRes.data ?? []).map((t: any) => [t.id, t]));
  const stepsByJob = new Map<string, any[]>();
  for (const s of stepsRes.data ?? []) {
    const arr = stepsByJob.get(s.job_id) ?? [];
    arr.push(s);
    stepsByJob.set(s.job_id, arr);
  }

  const enriched = (jobsRes.data ?? []).map((j: any) => {
    const t = tenantMap.get(j.tenant_id);
    const jobSteps = [...(stepsByJob.get(j.id) ?? [])].sort((a: any, b: any) => {
      const idxA = PROVISIONING_STEP_KEYS.indexOf(a.step_key);
      const idxB = PROVISIONING_STEP_KEYS.indexOf(b.step_key);
      return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
    });
    const activeStep =
      jobSteps.find((s) => s.status === "running" || s.status === "failed" || s.status === "pending") ||
      jobSteps[jobSteps.length - 1];
    return {
      ...j,
      tenant_name: t?.name || "Tenant",
      tenant_slug: t?.slug || j.tenant_id,
      customer_type: t?.customer_type || "individual_cabinet",
      current_step: activeStep?.step_key || "create_database_schema",
      steps: jobSteps.map((s: any, idx: number) => ({
        id: s.id,
        job_id: s.job_id,
        step_number: idx + 1,
        step_name: s.step_key,
        status: s.status,
        error_details: s.safe_output?.error || null,
        started_at: s.started_at,
        completed_at: s.finished_at,
      })),
    };
  });

  return { success: true as const, data: enriched };
}

export async function completeProvisioningJobAction(jobId: string) {
  if (!UUID_REGEX.test(jobId)) return { success: false as const, error: "Job inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PROVISIONING_EXECUTE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const nowIso = new Date().toISOString();

  const jobRes = await cpQuery<any>(adminClient, "tenant_provisioning_jobs", (t) =>
    t
      .update({
        status: "succeeded",
        finished_at: nowIso,
        error_code: null,
        safe_error_summary: null,
      })
      .eq("id", jobId)
      .select("*")
      .maybeSingle()
  );

  if (jobRes.error || !jobRes.data) {
    return { success: false as const, error: jobRes.error?.message || "Job não encontrado." };
  }

  await cpQuery(adminClient, "tenant_provisioning_steps", (t) =>
    t
      .update({ status: "succeeded", finished_at: nowIso })
      .eq("job_id", jobId)
      .in("status", ["pending", "running", "failed"])
  );

  const tenantInfoRes = await cpQuery<any>(adminClient, "platform_tenants", (t) =>
    t.select("external_runtime_org_id").eq("id", jobRes.data.tenant_id).maybeSingle()
  );
  const runtimeOrgId = tenantInfoRes.data?.external_runtime_org_id
    ? String(tenantInfoRes.data.external_runtime_org_id)
    : null;

  const jobType = String(jobRes.data.job_type || "create");
  if (jobType === "suspend") {
    await cpQuery(adminClient, "platform_tenants", (t) =>
      t.update({ status: "suspended", lifecycle_state: "closing", updated_at: nowIso }).eq("id", jobRes.data.tenant_id)
    );
    if (runtimeOrgId) await syncOrganizationOperationalStatus(adminClient, runtimeOrgId, "suspended");
  } else if (jobType === "close") {
    await cpQuery(adminClient, "platform_tenants", (t) =>
      t
        .update({ status: "archived", lifecycle_state: "archived", updated_at: nowIso })
        .eq("id", jobRes.data.tenant_id)
    );
    if (runtimeOrgId) await syncOrganizationOperationalStatus(adminClient, runtimeOrgId, "suspended");
  } else if (jobType === "create" || jobType === "resume") {
    await cpQuery(adminClient, "platform_tenants", (t) =>
      t
        .update({ status: "active", lifecycle_state: "active", updated_at: nowIso })
        .eq("id", jobRes.data.tenant_id)
    );
    if (runtimeOrgId) await syncOrganizationOperationalStatus(adminClient, runtimeOrgId, "active");
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "provisioning.job.complete",
    resourceType: "tenant_provisioning_jobs",
    resourceId: jobId,
    tenantId: jobRes.data.tenant_id,
    metadata: { job_type: jobType },
  });

  revalidatePath("/provisionamento");
  revalidatePath("/clientes");
  revalidatePath("/");
  return { success: true as const, data: jobRes.data };
}

export async function listAuditEventsAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.AUDIT_READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const [eventsRes, adminsRes, tenantsRes] = await Promise.all([
    cpQuery<any[]>(adminClient, "platform_audit_events", (t) =>
      t.select("*").order("occurred_at", { ascending: false }).limit(150)
    ),
    cpQuery<any[]>(adminClient, "platform_admins", (t) => t.select("id, display_name, email")),
    cpQuery<any[]>(adminClient, "platform_tenants", (t) => t.select("id, name")),
  ]);

  if (eventsRes.error) {
    return { success: false as const, error: eventsRes.error.message };
  }

  const adminMap = new Map((adminsRes.data ?? []).map((a: any) => [a.id, a]));
  const tenantMap = new Map((tenantsRes.data ?? []).map((t: any) => [t.id, t]));

  const enriched = (eventsRes.data ?? []).map((ev: any) => {
    const actor = ev.actor_admin_id ? adminMap.get(ev.actor_admin_id) : null;
    const tenant = ev.tenant_id ? tenantMap.get(ev.tenant_id) : null;
    return {
      ...ev,
      actor_name: actor ? `${actor.display_name}` : ev.actor_admin_id ? "Operador Master" : "Sistema Control Plane",
      tenant_name: tenant?.name || null,
    };
  });

  return { success: true as const, data: enriched };
}

export async function listSupportAccessRequestsAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const [reqRes, grantsRes, adminsRes, tenantsRes] = await Promise.all([
    cpQuery<any[]>(adminClient, "support_access_requests", (t) =>
      t.select("*").order("requested_at", { ascending: false }).limit(100)
    ),
    cpQuery<any[]>(adminClient, "support_access_grants", (t) => t.select("*")),
    cpQuery<any[]>(adminClient, "platform_admins", (t) => t.select("id, display_name, email")),
    cpQuery<any[]>(adminClient, "platform_tenants", (t) => t.select("id, name, slug").order("name", { ascending: true })),
  ]);

  if (reqRes.error) {
    return { success: false as const, error: reqRes.error.message };
  }

  const adminMap = new Map((adminsRes.data ?? []).map((a: any) => [a.id, a]));
  const tenantMap = new Map((tenantsRes.data ?? []).map((t: any) => [t.id, t]));
  const grantByReq = new Map((grantsRes.data ?? []).map((g: any) => [g.request_id, g]));

  const nowMs = Date.now();
  const enriched = (reqRes.data ?? []).map((r: any) => {
    const requester = adminMap.get(r.requested_by);
    const approver = r.approved_by ? adminMap.get(r.approved_by) : null;
    const tenant = tenantMap.get(r.tenant_id);
    const grant = grantByReq.get(r.id);
    const effectiveExpiresAt = grant?.expires_at || r.expires_at;
    const isExpired =
      (r.status === "approved" || r.status === "pending") &&
      new Date(effectiveExpiresAt).getTime() <= nowMs;
    const durationMinutes = Math.max(
      1,
      Math.round((new Date(r.expires_at).getTime() - new Date(r.requested_at).getTime()) / 60000)
    );
    return {
      ...r,
      tenant_name: tenant?.name || r.tenant_id,
      tenant_slug: tenant?.slug || "",
      requester_name: requester?.display_name || r.requested_by,
      approver_name: approver?.display_name || null,
      grant_id: grant?.id || null,
      grant_expires_at: grant?.expires_at || null,
      grant_revoked_at: grant?.revoked_at || null,
      is_expired: isExpired,
      status: grant?.revoked_at ? "revoked" : isExpired ? "expired" : r.status,
      duration_minutes: durationMinutes,
    };
  });

  return {
    success: true as const,
    currentAdminId: admin.id,
    tenants: tenantsRes.data ?? [],
    data: enriched,
  };
}

export async function createSupportAccessRequestAction(input: {
  tenantId: string;
  scope: string;
  purpose: string;
  durationMinutes: number;
}) {
  if (!UUID_REGEX.test(input.tenantId)) {
    return { success: false as const, error: "Selecione um inquilino válido." };
  }
  if (!input.purpose || input.purpose.trim().length < 10) {
    return { success: false as const, error: "Justificativa deve ter ao menos 10 caracteres." };
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.SUPPORT_JIT_REQUEST);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const clampedMins = Math.min(120, Math.max(15, Number(input.durationMinutes) || 60));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + clampedMins * 60000).toISOString();

  const res = await cpQuery<any>(adminClient, "support_access_requests", (t) =>
    t
      .insert({
        tenant_id: input.tenantId,
        requested_by: admin.id,
        purpose: input.purpose.trim(),
        requested_scope: input.scope || "read_diagnostics",
        status: "pending",
        requested_at: now.toISOString(),
        expires_at: expiresAt,
      })
      .select("*")
      .single()
  );

  if (res.error || !res.data) {
    return { success: false as const, error: res.error?.message || "Erro ao criar solicitação JIT." };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "support.jit.request_created",
    resourceType: "support_access_requests",
    resourceId: res.data.id,
    tenantId: input.tenantId,
    metadata: { scope: input.scope, duration_minutes: clampedMins },
  });

  revalidatePath("/suporte");
  return { success: true as const, data: res.data };
}

export async function decideSupportAccessRequestAction(
  requestId: string,
  decision: "approve" | "deny"
) {
  if (!UUID_REGEX.test(requestId)) return { success: false as const, error: "Solicitação inválida." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.SUPPORT_JIT_APPROVE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const reqLookup = await cpQuery<any>(adminClient, "support_access_requests", (t) =>
    t.select("*").eq("id", requestId).maybeSingle()
  );

  if (reqLookup.error || !reqLookup.data) {
    return { success: false as const, error: "Solicitação não encontrada." };
  }

  const reqRow = reqLookup.data;
  if (reqRow.status !== "pending") {
    return { success: false as const, error: "Esta solicitação já foi decidida anteriormente." };
  }

  if (decision === "approve" && reqRow.requested_by === admin.id) {
    return {
      success: false as const,
      error: "DUPLA CUSTÓDIA EXIGIDA: O solicitante não pode aprovar a própria requisição JIT.",
    };
  }

  const nowIso = new Date().toISOString();
  const nextStatus = decision === "approve" ? "approved" : "denied";

  const upd = await cpQuery<any>(adminClient, "support_access_requests", (t) =>
    t
      .update({
        status: nextStatus,
        approved_by: admin.id,
        approved_at: nowIso,
      })
      .eq("id", requestId)
      .select("*")
      .single()
  );

  if (upd.error) {
    return { success: false as const, error: upd.error.message };
  }

  if (decision === "approve") {
    await cpQuery(adminClient, "support_access_grants", (t) =>
      t.insert({
        request_id: requestId,
        grant_scope: reqRow.requested_scope,
        granted_at: nowIso,
        expires_at: reqRow.expires_at,
      })
    );
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: decision === "approve" ? "support.jit.grant_approved" : "support.jit.grant_denied",
    resourceType: "support_access_requests",
    resourceId: requestId,
    tenantId: reqRow.tenant_id,
    result: decision === "approve" ? "success" : "denied",
    metadata: { requested_by: reqRow.requested_by },
  });

  revalidatePath("/suporte");
  return { success: true as const, data: upd.data };
}

export async function getMonitoringTelemetryAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;

  // Real runtime latency probes
  const dbStart = Date.now();
  const orgProbe = await adminClient.from("organizations").select("id").limit(1);
  const dbLatency = Date.now() - dbStart;

  const cpStart = Date.now();
  const cpProbe = await cpQuery<any[]>(adminClient, "platform_tenants", (t) =>
    t.select("id").limit(1)
  );
  const cpLatency = Date.now() - cpStart;

  const authStart = Date.now();
  const authProbe = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1 });
  const authLatency = Date.now() - authStart;

  const storageStart = Date.now();
  const storageProbe = await adminClient.storage.listBuckets();
  const storageLatency = Date.now() - storageStart;

  let geminiStatus: "healthy" | "degraded" | "down" = "degraded";
  let geminiLatency = 0;
  let geminiDetails = "GEMINI_API_KEY ausente";
  if (process.env.GEMINI_API_KEY) {
    const aiStart = Date.now();
    try {
      const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}?key=${process.env.GEMINI_API_KEY}`,
        { cache: "no-store" }
      );
      geminiLatency = Date.now() - aiStart;
      geminiStatus = res.ok ? "healthy" : "degraded";
      geminiDetails = res.ok ? `Modelo ${model} operacional` : `HTTP ${res.status} em ${model}`;
    } catch {
      geminiLatency = Date.now() - aiStart;
      geminiStatus = "down";
      geminiDetails = "Falha de conexão com API Gemini";
    }
  }

  const [servicesRes, incidentsRes] = await Promise.all([
    cpQuery<any[]>(adminClient, "platform_services", (t) => t.select("*").order("service_key", { ascending: true })),
    cpQuery<any[]>(adminClient, "platform_incidents", (t) =>
      t.select("*").order("detected_at", { ascending: false }).limit(20)
    ),
  ]);

  const liveServices = [
    {
      id: "probe-db-op",
      name: "Supabase PostgreSQL (Operational Plane)",
      category: "Banco de Dados & RLS",
      status: orgProbe.error ? ("degraded" as const) : ("healthy" as const),
      latency_ms: dbLatency,
      last_checked: new Date().toISOString(),
      details: orgProbe.error ? orgProbe.error.message : "Leitura verificada em public.organizations",
      iconType: "database" as const,
    },
    {
      id: "probe-db-cp",
      name: "Control Plane Registry",
      category: "Schema de Governança",
      status: cpProbe.error ? ("degraded" as const) : ("healthy" as const),
      latency_ms: cpLatency,
      last_checked: new Date().toISOString(),
      details: cpProbe.error
        ? cpProbe.error.message
        : `Schema ativo: ${cpProbe.schema}.platform_tenants`,
      iconType: "workers" as const,
    },
    {
      id: "probe-auth",
      name: "Supabase Auth & TOTP MFA",
      category: "Identidade & Segurança",
      status: authProbe.error ? ("degraded" as const) : ("healthy" as const),
      latency_ms: authLatency,
      last_checked: new Date().toISOString(),
      details: authProbe.error
        ? authProbe.error.message
        : "Admin Auth API responsiva · Política AAL2 TOTP ativa",
      iconType: "auth" as const,
    },
    {
      id: "probe-storage",
      name: "Supabase Storage & Anexos",
      category: "Armazenamento de Mídia",
      status: storageProbe.error ? ("degraded" as const) : ("healthy" as const),
      latency_ms: storageLatency,
      last_checked: new Date().toISOString(),
      details: storageProbe.error
        ? storageProbe.error.message
        : `${(storageProbe.data ?? []).length} bucket(s) operacional(is)`,
      iconType: "storage" as const,
    },
    {
      id: "probe-gemini",
      name: "Gemini AI Engine (Assistente Legislativo)",
      category: "Motor de Inteligência Artificial",
      status: geminiStatus,
      latency_ms: geminiLatency,
      last_checked: new Date().toISOString(),
      details: geminiDetails,
      iconType: "workers" as const,
    },
    ...(servicesRes.data ?? []).map((svc: any) => {
      const key = String(svc.service_key || "").toLowerCase();
      let mappedLatency = cpLatency;
      let mappedStatus = (
        svc.status === "healthy" || svc.status === "degraded" || svc.status === "down"
          ? svc.status
          : "degraded"
      ) as "healthy" | "degraded" | "down";

      if (key.includes("ai") || key.includes("gemini")) {
        mappedLatency = geminiLatency;
        mappedStatus = geminiStatus;
      } else if (key.includes("auth")) {
        mappedLatency = authLatency;
      } else if (key.includes("storage")) {
        mappedLatency = storageLatency;
      } else if (key.includes("db") || key.includes("postgres")) {
        mappedLatency = dbLatency;
      }

      return {
        id: svc.id,
        name: svc.display_name,
        category: `${svc.environment === "production" ? "Produção" : svc.environment} · ${svc.criticality === "critical" ? "Crítico" : svc.criticality === "high" ? "Alto" : "Normal"}`,
        status: mappedStatus,
        latency_ms: mappedLatency,
        last_checked: new Date().toISOString(),
        details: `Chave: ${svc.service_key}`,
        iconType: "edge" as const,
      };
    }),
  ];

  return {
    success: true as const,
    data: {
      checkedAt: new Date().toISOString(),
      services: liveServices,
      incidents: (incidentsRes.data ?? []).map((inc: any) => ({
        id: inc.id,
        title: inc.title,
        severity: inc.severity,
        status: inc.status,
        summary: inc.summary_safe || "Sem detalhes adicionais.",
        opened_at: inc.detected_at,
        resolved_at: inc.resolved_at,
      })),
    },
  };
}
