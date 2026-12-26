import { createClient as createAdminClient } from "@supabase/supabase-js";

export const ALL_PLATFORM_MODULE_KEYS = [
  "crm",
  "demands",
  "agenda",
  "team",
  "legislative",
  "inspections",
  "participation",
  "reports_vault",
  "assistive_ai",
] as const;

export type PlatformModuleKey = (typeof ALL_PLATFORM_MODULE_KEYS)[number];

export interface TenantPlanLimits {
  maxMembers?: number;
  maxCitizens?: number;
  maxDemandsMonth?: number;
  storageGb?: number;
}

export interface TenantEntitlementsResult {
  organizationId: string;
  tenantId: string | null;
  configured: boolean;
  tenantStatus: string | null;
  subscriptionStatus: string | null;
  isSuspended: boolean;
  planKey: string | null;
  planName: string | null;
  limits: TenantPlanLimits;
  enabledModules: string[];
  disabledModules: string[];
}

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminClient(url, serviceKey);
}

async function queryControlPlane<T = any>(
  adminClient: any,
  table: string,
  executor: (ref: any) => Promise<{ data: T | null; error: any }>
): Promise<{ data: T | null; error: any }> {
  const cpRes = await executor(adminClient.schema("control_plane").from(table));
  if (!cpRes.error) return cpRes;
  const msg = String(cpRes.error?.message || "").toLowerCase();
  if (
    cpRes.error?.code === "PGRST106" ||
    cpRes.error?.code === "PGRST205" ||
    msg.includes("control_plane") ||
    msg.includes("schema")
  ) {
    return executor(adminClient.from(table));
  }
  return cpRes;
}

export async function isOrganizationActive(organizationId: string): Promise<{
  active: boolean;
  status: string;
}> {
  const adminClient = getServiceClient();
  if (!adminClient) return { active: true, status: "active" };

  try {
    const { data: orgRow } = await adminClient
      .from("organizations")
      .select("id, status, platform_tenant_id")
      .eq("id", organizationId)
      .maybeSingle();

    if (!orgRow) return { active: false, status: "missing" };
    if (orgRow.status !== "active") {
      return { active: false, status: String(orgRow.status || "suspended") };
    }

    if (orgRow.platform_tenant_id) {
      const { data: tenantRow } = await queryControlPlane<any>(adminClient, "platform_tenants", (t) =>
        t.select("status").eq("id", orgRow.platform_tenant_id).maybeSingle()
      );
      if (tenantRow && tenantRow.status !== "active") {
        return { active: false, status: String(tenantRow.status) };
      }
    }

    return { active: true, status: "active" };
  } catch {
    return { active: true, status: "active" };
  }
}

export async function getOrganizationEntitlements(
  organizationId: string
): Promise<TenantEntitlementsResult> {
  const fallbackAll: TenantEntitlementsResult = {
    organizationId,
    tenantId: null,
    configured: false,
    tenantStatus: "active",
    subscriptionStatus: "active",
    isSuspended: false,
    planKey: null,
    planName: null,
    limits: {},
    enabledModules: [...ALL_PLATFORM_MODULE_KEYS],
    disabledModules: [],
  };

  const adminClient = getServiceClient();
  if (!adminClient) {
    return fallbackAll;
  }

  try {
    const { data: orgRow } = await adminClient
      .from("organizations")
      .select("id, status, platform_tenant_id, slug")
      .eq("id", organizationId)
      .maybeSingle();

    const orgStatus = String(orgRow?.status || "active");
    let tenantId: string | null = orgRow?.platform_tenant_id ?? null;
    let tenantStatus: string | null = null;

    if (tenantId) {
      const { data: tById } = await queryControlPlane<any>(adminClient, "platform_tenants", (t) =>
        t.select("id, status").eq("id", tenantId).maybeSingle()
      );
      tenantStatus = tById?.status ? String(tById.status) : null;
    } else if (orgRow?.slug) {
      const { data: tRow } = await queryControlPlane<any>(adminClient, "platform_tenants", (t) =>
        t.select("id, status").eq("slug", orgRow.slug).maybeSingle()
      );
      tenantId = tRow?.id ?? null;
      tenantStatus = tRow?.status ? String(tRow.status) : null;
    }

    const isSuspended =
      !orgRow ||
      orgStatus !== "active" ||
      (tenantStatus !== null && tenantStatus !== "active");

    if (!tenantId) {
      return {
        ...fallbackAll,
        tenantStatus: tenantStatus ?? orgStatus,
        isSuspended,
        enabledModules: isSuspended ? [] : [...ALL_PLATFORM_MODULE_KEYS],
        disabledModules: isSuspended ? [...ALL_PLATFORM_MODULE_KEYS] : [],
      };
    }

    const [modulesRes, entitlementsRes, subsRes] = await Promise.all([
      queryControlPlane<any[]>(adminClient, "platform_modules", (t) =>
        t.select("id, module_key, name, status")
      ),
      queryControlPlane<any[]>(adminClient, "tenant_module_entitlements", (t) =>
        t.select("module_id, status").eq("tenant_id", tenantId)
      ),
      queryControlPlane<any>(adminClient, "tenant_subscriptions", (t) =>
        t
          .select("plan_id, status, ends_at")
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      ),
    ]);

    const subscriptionStatus = subsRes.data?.status ? String(subsRes.data.status) : "active";
    const subEndsAt = subsRes.data?.ends_at ? new Date(String(subsRes.data.ends_at)).getTime() : null;
    const isExpired = Boolean(subEndsAt && Number.isFinite(subEndsAt) && subEndsAt < Date.now());
    const subInactive =
      isExpired ||
      ["cancelled", "canceled", "paused", "expired", "suspended", "past_due"].includes(
        subscriptionStatus.toLowerCase()
      );

    let planKey: string | null = null;
    let planName: string | null = null;
    let limits: TenantPlanLimits = {};
    if (subsRes.data?.plan_id) {
      const { data: planRow } = await queryControlPlane<any>(adminClient, "platform_plans", (t) =>
        t.select("plan_key, name, limits").eq("id", subsRes.data.plan_id).maybeSingle()
      );
      planKey = planRow?.plan_key ?? null;
      planName = planRow?.name ?? null;
      if (planRow?.limits && typeof planRow.limits === "object") {
        limits = {
          maxMembers: Number(planRow.limits.max_members) || undefined,
          maxCitizens: Number(planRow.limits.max_citizens) || undefined,
          maxDemandsMonth: Number(planRow.limits.max_demands_month) || undefined,
          storageGb: Number(planRow.limits.storage_gb) || undefined,
        };
      }
    }

    if (isSuspended || subInactive) {
      return {
        organizationId,
        tenantId,
        configured: true,
        tenantStatus: tenantStatus ?? orgStatus,
        subscriptionStatus,
        isSuspended: true,
        planKey,
        planName,
        limits,
        enabledModules: [],
        disabledModules: [...ALL_PLATFORM_MODULE_KEYS],
      };
    }

    const allModules = modulesRes.data ?? [];
    const entRows = entitlementsRes.data ?? [];
    if (allModules.length === 0 || entRows.length === 0) {
      return {
        ...fallbackAll,
        tenantId,
        tenantStatus: tenantStatus ?? orgStatus,
        subscriptionStatus,
        isSuspended: false,
        planKey,
        planName,
        limits,
      };
    }

    const statusByModuleId = new Map<string, string>(
      entRows.map((row: any) => [row.module_id, String(row.status || "disabled")])
    );

    const enabledModules: string[] = [];
    const disabledModules: string[] = [];
    for (const mod of allModules) {
      if (mod.status !== "active") {
        disabledModules.push(mod.module_key);
        continue;
      }
      const entStatus = statusByModuleId.get(mod.id);
      if (entStatus === undefined || entStatus === "enabled") {
        enabledModules.push(mod.module_key);
      } else {
        disabledModules.push(mod.module_key);
      }
    }

    return {
      organizationId,
      tenantId,
      configured: true,
      tenantStatus: tenantStatus ?? orgStatus,
      subscriptionStatus,
      isSuspended: false,
      planKey,
      planName,
      limits,
      enabledModules,
      disabledModules,
    };
  } catch {
    return fallbackAll;
  }
}

export async function isModuleEnabledForOrganization(
  organizationId: string,
  moduleKey: PlatformModuleKey
): Promise<boolean> {
  const ent = await getOrganizationEntitlements(organizationId);
  if (ent.isSuspended) return false;
  if (!ent.configured) return true;
  return ent.enabledModules.includes(moduleKey);
}

export async function requireModuleEnabled(
  organizationId: string,
  moduleKey: PlatformModuleKey
): Promise<{ ok: true } | { ok: false; error: string; status: 403 }> {
  const ent = await getOrganizationEntitlements(organizationId);
  if (ent.isSuspended) {
    return {
      ok: false,
      status: 403,
      error: "Acesso suspenso ou assinatura inativa para esta organização.",
    };
  }
  if (ent.configured && !ent.enabledModules.includes(moduleKey)) {
    return {
      ok: false,
      status: 403,
      error: `Módulo "${moduleKey}" desabilitado para esta organização pelo Control Plane.`,
    };
  }
  return { ok: true };
}

export type PlanQuotaResource = "members" | "citizens" | "demands_month";

export async function checkPlanQuota(
  organizationId: string,
  resource: PlanQuotaResource
): Promise<{ ok: true; current: number; limit?: number } | { ok: false; error: string; status: 403 }> {
  const ent = await getOrganizationEntitlements(organizationId);
  if (ent.isSuspended) {
    return {
      ok: false,
      status: 403,
      error: "Acesso suspenso ou assinatura inativa para esta organização.",
    };
  }

  const limit =
    resource === "members"
      ? ent.limits.maxMembers
      : resource === "citizens"
        ? ent.limits.maxCitizens
        : ent.limits.maxDemandsMonth;

  if (!limit || !Number.isFinite(limit) || limit <= 0) {
    return { ok: true, current: 0 };
  }

  const adminClient = getServiceClient();
  if (!adminClient) {
    return { ok: true, current: 0, limit };
  }

  let current = 0;
  if (resource === "members") {
    const { count } = await adminClient
      .from("memberships")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("status", "active");
    current = count ?? 0;
  } else if (resource === "citizens") {
    const { count } = await adminClient
      .from("citizens")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId);
    current = count ?? 0;
  } else {
    const now = new Date();
    const monthStartIso = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0)).toISOString();
    const { count } = await adminClient
      .from("demands")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .gte("created_at", monthStartIso);
    current = count ?? 0;
  }

  if (current >= limit) {
    const labelMap: Record<PlanQuotaResource, string> = {
      members: "membros ativos na equipe",
      citizens: "cidadãos cadastrados no CRM",
      demands_month: "demandas mensais",
    };
    return {
      ok: false,
      status: 403,
      error: `Limite do plano ${ent.planName || ent.planKey || "contratado"} atingido para ${labelMap[resource]} (${current}/${limit}).`,
    };
  }

  return { ok: true, current, limit };
}
