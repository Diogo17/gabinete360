"use server";

import { revalidatePath } from "next/cache";
import { cpQuery, requireVerifiedMasterContext } from "../supabase/control-plane";
import { MASTER_PERMISSIONS, logPlatformAuditEvent } from "../rbac";
import { syncDefaultEntitlementsForTenant } from "./provision-helpers";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function upsertPlatformPlanAction(input: {
  id?: string;
  plan_key: string;
  name: string;
  billing_period: "monthly" | "annual" | "custom";
  status: "active" | "retired";
  description?: string;
  price_reais: number;
  max_members: number;
  max_citizens: number;
  max_demands_month: number;
  storage_gb: number;
}) {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const cleanKey = input.plan_key.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (cleanKey.length < 2 || input.name.trim().length < 2) {
    return { success: false as const, error: "Informe chave (plan_key) e nome válidos." };
  }

  const { adminClient, admin } = auth.ctx;
  const payload = {
    plan_key: cleanKey,
    name: input.name.trim(),
    billing_period: input.billing_period,
    status: input.status,
    limits: {
      description: input.description?.trim() || "",
      price_cents: Math.max(0, Math.round((Number(input.price_reais) || 0) * 100)),
      max_members: Math.max(1, Math.round(Number(input.max_members) || 5)),
      max_citizens: Math.max(50, Math.round(Number(input.max_citizens) || 1000)),
      max_demands_month: Math.max(50, Math.round(Number(input.max_demands_month) || 200)),
      storage_gb: Math.max(1, Math.round(Number(input.storage_gb) || 5)),
    },
  };

  const res =
    input.id && UUID_REGEX.test(input.id)
      ? await cpQuery<any>(adminClient, "platform_plans", (t) =>
          t.update(payload).eq("id", input.id).select("*").single()
        )
      : await cpQuery<any>(adminClient, "platform_plans", (t) =>
          t.upsert(payload, { onConflict: "plan_key" }).select("*").single()
        );

  if (res.error) {
    return { success: false as const, error: res.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: input.id ? "plan.update" : "plan.create",
    resourceType: "platform_plans",
    resourceId: res.data?.id,
    metadata: { plan_key: cleanKey, status: input.status },
  });

  revalidatePath("/planos");
  return { success: true as const, data: res.data };
}

export async function deletePlatformPlanAction(planId: string) {
  if (!UUID_REGEX.test(planId)) return { success: false as const, error: "Plano inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const subsRes = await cpQuery<any[]>(adminClient, "tenant_subscriptions", (t) =>
    t.select("id").eq("plan_id", planId).limit(1)
  );
  if ((subsRes.data ?? []).length > 0) {
    return {
      success: false as const,
      error: "Plano vinculado a assinaturas existentes. Altere o status para 'retired' ao invés de excluir.",
    };
  }

  await cpQuery(adminClient, "platform_plan_modules", (t) => t.delete().eq("plan_id", planId));
  const del = await cpQuery(adminClient, "platform_plans", (t) => t.delete().eq("id", planId));
  if (del.error) return { success: false as const, error: del.error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "plan.delete",
    resourceType: "platform_plans",
    resourceId: planId,
  });

  revalidatePath("/planos");
  return { success: true as const };
}

export async function upsertPlatformModuleAction(input: {
  id?: string;
  module_key: string;
  name: string;
  description?: string;
  status: "active" | "inactive" | "retired";
  release_channel: "stable" | "beta" | "internal";
}) {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const cleanKey = input.module_key.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (cleanKey.length < 2 || input.name.trim().length < 2) {
    return { success: false as const, error: "Informe chave e nome válidos para o módulo." };
  }

  const { adminClient, admin } = auth.ctx;
  const payload = {
    module_key: cleanKey,
    name: input.name.trim(),
    description: input.description?.trim() || null,
    status: input.status,
    release_channel: input.release_channel,
  };

  const res =
    input.id && UUID_REGEX.test(input.id)
      ? await cpQuery<any>(adminClient, "platform_modules", (t) =>
          t.update(payload).eq("id", input.id).select("*").single()
        )
      : await cpQuery<any>(adminClient, "platform_modules", (t) =>
          t.upsert(payload, { onConflict: "module_key" }).select("*").single()
        );

  if (res.error) return { success: false as const, error: res.error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: input.id ? "module.update" : "module.create",
    resourceType: "platform_modules",
    resourceId: res.data?.id,
    metadata: { module_key: cleanKey, status: input.status },
  });

  revalidatePath("/planos");
  return { success: true as const, data: res.data };
}

export async function deletePlatformModuleAction(moduleId: string) {
  if (!UUID_REGEX.test(moduleId)) return { success: false as const, error: "Módulo inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  await cpQuery(adminClient, "platform_plan_modules", (t) => t.delete().eq("module_id", moduleId));
  await cpQuery(adminClient, "tenant_module_entitlements", (t) => t.delete().eq("module_id", moduleId));

  const del = await cpQuery(adminClient, "platform_modules", (t) => t.delete().eq("id", moduleId));
  if (del.error) return { success: false as const, error: del.error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "module.delete",
    resourceType: "platform_modules",
    resourceId: moduleId,
  });

  revalidatePath("/planos");
  return { success: true as const };
}

export async function togglePlanModuleDefaultAction(
  planId: string,
  moduleId: string,
  enabled: boolean
) {
  if (!UUID_REGEX.test(planId) || !UUID_REGEX.test(moduleId)) {
    return { success: false as const, error: "Identificador de plano ou módulo inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const res = await cpQuery<any>(adminClient, "platform_plan_modules", (t) =>
    t
      .upsert(
        {
          plan_id: planId,
          module_id: moduleId,
          default_enabled: enabled,
        },
        { onConflict: "plan_id,module_id" }
      )
      .select("*")
      .single()
  );

  if (res.error) return { success: false as const, error: res.error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "plan.module_matrix.update",
    resourceType: "platform_plan_modules",
    resourceId: `${planId}:${moduleId}`,
    metadata: { plan_id: planId, module_id: moduleId, default_enabled: enabled },
  });

  revalidatePath("/planos");
  return { success: true as const, data: res.data };
}

export async function propagatePlanMatrixToTenantsAction(planId: string) {
  if (!UUID_REGEX.test(planId)) return { success: false as const, error: "Plano inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const subsRes = await cpQuery<any[]>(adminClient, "tenant_subscriptions", (t) =>
    t.select("tenant_id, status").eq("plan_id", planId)
  );
  if (subsRes.error) return { success: false as const, error: subsRes.error.message };

  const tenantIds = Array.from(
    new Set(
      (subsRes.data ?? [])
        .filter((s) => !["cancelled", "canceled"].includes(String(s.status || "").toLowerCase()))
        .map((s) => s.tenant_id as string)
        .filter(Boolean)
    )
  );

  for (const tenantId of tenantIds) {
    await syncDefaultEntitlementsForTenant(adminClient, tenantId, planId, admin.id);
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "plan.module_matrix.propagate",
    resourceType: "platform_plan_modules",
    resourceId: planId,
    metadata: { plan_id: planId, synced_tenants: tenantIds.length },
  });

  revalidatePath("/planos");
  revalidatePath("/tenants");
  return { success: true as const, syncedCount: tenantIds.length };
}
