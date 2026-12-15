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

export interface TenantEntitlementsResult {
  organizationId: string;
  tenantId: string | null;
  configured: boolean;
  planKey: string | null;
  planName: string | null;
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

export async function getOrganizationEntitlements(
  organizationId: string
): Promise<TenantEntitlementsResult> {
  const fallbackAll: TenantEntitlementsResult = {
    organizationId,
    tenantId: null,
    configured: false,
    planKey: null,
    planName: null,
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
      .select("id, platform_tenant_id, slug")
      .eq("id", organizationId)
      .maybeSingle();

    let tenantId: string | null = orgRow?.platform_tenant_id ?? null;
    if (!tenantId && orgRow?.slug) {
      const { data: tRow } = await queryControlPlane<any>(adminClient, "platform_tenants", (t) =>
        t.select("id").eq("slug", orgRow.slug).maybeSingle()
      );
      tenantId = tRow?.id ?? null;
    }

    if (!tenantId) {
      return fallbackAll;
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
          .select("plan_id, status")
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      ),
    ]);

    let planKey: string | null = null;
    let planName: string | null = null;
    if (subsRes.data?.plan_id) {
      const { data: planRow } = await queryControlPlane<any>(adminClient, "platform_plans", (t) =>
        t.select("plan_key, name").eq("id", subsRes.data.plan_id).maybeSingle()
      );
      planKey = planRow?.plan_key ?? null;
      planName = planRow?.name ?? null;
    }

    const allModules = modulesRes.data ?? [];
    const entRows = entitlementsRes.data ?? [];
    if (allModules.length === 0 || entRows.length === 0) {
      return {
        ...fallbackAll,
        tenantId,
        planKey,
        planName,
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
      planKey,
      planName,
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
  if (!ent.configured) return true;
  return ent.enabledModules.includes(moduleKey);
}
