import { createAdminClient } from "../supabase/server";

export interface ActiveMasterAdmin {
  id: string;
  auth_user_id: string;
  display_name: string;
  email: string;
  status: string;
}

function isMissingSchemaOrRelation(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "PGRST106" || err.code === "42P01" || err.code === "3F000") {
    return true;
  }
  const msg = (err.message || "").toLowerCase();
  return msg.includes("control_plane") || msg.includes("does not exist") || msg.includes("schema");
}

function getPlatformAdminsTable(adminClient: any, useControlPlaneSchema: boolean) {
  return useControlPlaneSchema
    ? adminClient.schema("control_plane").from("platform_admins")
    : adminClient.from("platform_admins");
}

/**
 * Consulta administrador ativo do Control Plane usando auth_user_id + status='active',
 * suportando tanto o schema segregado `control_plane` (migration 004) quanto `public` (migration 001).
 */
export async function findActiveMasterAdmin(authUserId: string): Promise<{
  configured: boolean;
  admin: ActiveMasterAdmin | null;
}> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { configured: false, admin: null };
  }

  try {
    const adminClient = await createAdminClient();

    const cpRes = await getPlatformAdminsTable(adminClient, true)
      .select("id, auth_user_id, display_name, email, status")
      .eq("auth_user_id", authUserId)
      .eq("status", "active")
      .maybeSingle();

    if (!cpRes.error) {
      return { configured: true, admin: (cpRes.data as ActiveMasterAdmin | null) ?? null };
    }

    if (!isMissingSchemaOrRelation(cpRes.error)) {
      return { configured: true, admin: null };
    }

    const pubRes = await getPlatformAdminsTable(adminClient, false)
      .select("id, auth_user_id, display_name, email, status")
      .eq("auth_user_id", authUserId)
      .eq("status", "active")
      .maybeSingle();

    if (pubRes.error) {
      return { configured: true, admin: null };
    }

    return { configured: true, admin: (pubRes.data as ActiveMasterAdmin | null) ?? null };
  } catch {
    return { configured: false, admin: null };
  }
}

export async function updateMasterAdminDisplayName(authUserId: string, displayName: string) {
  const adminClient = await createAdminClient();
  const cpRes = await getPlatformAdminsTable(adminClient, true)
    .update({ display_name: displayName })
    .eq("auth_user_id", authUserId)
    .eq("status", "active")
    .select("id, auth_user_id, display_name, email, status")
    .maybeSingle();

  if (!cpRes.error) {
    return cpRes;
  }

  if (!isMissingSchemaOrRelation(cpRes.error)) {
    return cpRes;
  }

  return getPlatformAdminsTable(adminClient, false)
    .update({ display_name: displayName })
    .eq("auth_user_id", authUserId)
    .eq("status", "active")
    .select("id, auth_user_id, display_name, email, status")
    .maybeSingle();
}

export async function getMasterCommandCenterMetrics() {
  const adminClient = await createAdminClient();
  const orgsPromise = adminClient
    .from("organizations")
    .select("id", { count: "exact", head: true });

  const cpAdminsPromise = getPlatformAdminsTable(adminClient, true)
    .select("id", { count: "exact", head: true })
    .eq("status", "active");

  const [{ count: organizationsCount }, cpAdminsRes] = await Promise.all([
    orgsPromise,
    cpAdminsPromise,
  ]);

  let activeAdminsCount = cpAdminsRes.count ?? 0;
  if (cpAdminsRes.error && isMissingSchemaOrRelation(cpAdminsRes.error)) {
    const pubAdminsRes = await getPlatformAdminsTable(adminClient, false)
      .select("id", { count: "exact", head: true })
      .eq("status", "active");
    activeAdminsCount = pubAdminsRes.count ?? 0;
  }

  return {
    organizationsCount: organizationsCount ?? 0,
    activeAdminsCount,
  };
}
