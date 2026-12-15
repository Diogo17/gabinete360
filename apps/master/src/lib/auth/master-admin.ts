import { createAdminClient } from "../supabase/server";

export interface ActiveMasterAdmin {
  id: string;
  auth_user_id: string;
  display_name: string;
  email: string;
  status: string;
  last_login_at?: string | null;
  roleKeys: string[];
  primaryRole: string;
  permissions: string[];
}

const DEFAULT_ROLE_PERMS_FALLBACK: Record<string, string[]> = {
  super_admin: ["*"],
  platform_super_admin: ["*"],
  platform_security_admin: [
    "control_plane.read",
    "admins.manage",
    "monitoring.manage",
    "audit.read",
    "support.jit.request",
    "support.jit.approve",
  ],
  platform_ops: [
    "control_plane.read",
    "tenants.manage",
    "organizations.manage",
    "plans.manage",
    "provisioning.execute",
    "monitoring.manage",
    "audit.read",
    "support.jit.request",
  ],
  platform_operations: [
    "control_plane.read",
    "tenants.manage",
    "organizations.manage",
    "plans.manage",
    "provisioning.execute",
    "monitoring.manage",
    "audit.read",
    "support.jit.request",
  ],
  platform_support: [
    "control_plane.read",
    "monitoring.manage",
    "audit.read",
    "support.jit.request",
  ],
  platform_viewer: ["control_plane.read", "audit.read"],
  platform_auditor: ["control_plane.read", "audit.read"],
};

function isMissingSchemaOrRelation(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "PGRST106" || err.code === "42P01" || err.code === "3F000") {
    return true;
  }
  const msg = (err.message || "").toLowerCase();
  return msg.includes("control_plane") || msg.includes("does not exist") || msg.includes("schema");
}

function getPlatformTable(adminClient: any, table: string, useControlPlaneSchema: boolean) {
  return useControlPlaneSchema
    ? adminClient.schema("control_plane").from(table)
    : adminClient.from(table);
}

async function resolveAdminRolesAndPermissions(
  adminClient: any,
  platformAdminId: string,
  useControlPlaneSchema: boolean
): Promise<{ roleKeys: string[]; primaryRole: string; permissions: string[] }> {
  try {
    const nowIso = new Date().toISOString();
    const { data: assignments } = await getPlatformTable(
      adminClient,
      "platform_admin_role_assignments",
      useControlPlaneSchema
    )
      .select("role_id, expires_at")
      .eq("platform_admin_id", platformAdminId)
      .is("revoked_at", null);

    const activeRoleIds = (assignments ?? [])
      .filter((a: any) => !a.expires_at || a.expires_at > nowIso)
      .map((a: any) => a.role_id)
      .filter(Boolean);

    if (activeRoleIds.length === 0) {
      return { roleKeys: ["platform_viewer"], primaryRole: "platform_viewer", permissions: ["control_plane.read"] };
    }

    const { data: roles } = await getPlatformTable(adminClient, "platform_roles", useControlPlaneSchema)
      .select("id, role_key")
      .in("id", activeRoleIds)
      .eq("status", "active");

    const roleKeys: string[] = (roles ?? []).map((r: any) => String(r.role_key)).filter(Boolean);
    const primaryRole =
      roleKeys.includes("super_admin") || roleKeys.includes("platform_super_admin")
        ? "super_admin"
        : roleKeys[0] || "platform_viewer";

    if (roleKeys.includes("super_admin") || roleKeys.includes("platform_super_admin")) {
      return { roleKeys, primaryRole, permissions: ["*"] };
    }

    const { data: rolePerms } = await getPlatformTable(
      adminClient,
      "platform_role_permissions",
      useControlPlaneSchema
    )
      .select("permission_id")
      .in("role_id", activeRoleIds);

    const permIds = Array.from(
      new Set((rolePerms ?? []).map((rp: any) => rp.permission_id).filter(Boolean))
    );

    let permissions: string[] = [];
    if (permIds.length > 0) {
      const { data: permRows } = await getPlatformTable(
        adminClient,
        "platform_permissions",
        useControlPlaneSchema
      )
        .select("permission_key")
        .in("id", permIds);
      permissions = (permRows ?? []).map((p: any) => String(p.permission_key)).filter(Boolean);
    }

    if (permissions.length === 0) {
      permissions = Array.from(
        new Set(roleKeys.flatMap((rk) => DEFAULT_ROLE_PERMS_FALLBACK[rk] || ["control_plane.read"]))
      );
    }

    return { roleKeys, primaryRole, permissions };
  } catch {
    return { roleKeys: ["platform_viewer"], primaryRole: "platform_viewer", permissions: ["control_plane.read"] };
  }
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

    const cpRes = await getPlatformTable(adminClient, "platform_admins", true)
      .select("id, auth_user_id, display_name, email, status, last_login_at")
      .eq("auth_user_id", authUserId)
      .eq("status", "active")
      .maybeSingle();

    if (!cpRes.error) {
      if (!cpRes.data) return { configured: true, admin: null };
      const rbac = await resolveAdminRolesAndPermissions(adminClient, cpRes.data.id, true);
      return {
        configured: true,
        admin: {
          ...(cpRes.data as any),
          ...rbac,
        } as ActiveMasterAdmin,
      };
    }

    if (!isMissingSchemaOrRelation(cpRes.error)) {
      return { configured: true, admin: null };
    }

    const pubRes = await getPlatformTable(adminClient, "platform_admins", false)
      .select("id, auth_user_id, display_name, email, status, last_login_at")
      .eq("auth_user_id", authUserId)
      .eq("status", "active")
      .maybeSingle();

    if (pubRes.error || !pubRes.data) {
      return { configured: true, admin: null };
    }

    const rbac = await resolveAdminRolesAndPermissions(adminClient, pubRes.data.id, false);
    return {
      configured: true,
      admin: {
        ...(pubRes.data as any),
        ...rbac,
      } as ActiveMasterAdmin,
    };
  } catch {
    return { configured: false, admin: null };
  }
}

export async function updateMasterAdminLastLogin(adminId: string) {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
    const adminClient = await createAdminClient();
    const nowIso = new Date().toISOString();
    const cpRes = await getPlatformTable(adminClient, "platform_admins", true)
      .update({ last_login_at: nowIso })
      .eq("id", adminId);
    if (cpRes.error && isMissingSchemaOrRelation(cpRes.error)) {
      await getPlatformTable(adminClient, "platform_admins", false)
        .update({ last_login_at: nowIso })
        .eq("id", adminId);
    }
  } catch {
    // Registro de último login é best-effort
  }
}

export async function updateMasterAdminDisplayName(authUserId: string, displayName: string) {
  const adminClient = await createAdminClient();
  const cpRes = await getPlatformTable(adminClient, "platform_admins", true)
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

  return getPlatformTable(adminClient, "platform_admins", false)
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

  const cpAdminsPromise = getPlatformTable(adminClient, "platform_admins", true)
    .select("id", { count: "exact", head: true })
    .eq("status", "active");

  const [{ count: organizationsCount }, cpAdminsRes] = await Promise.all([
    orgsPromise,
    cpAdminsPromise,
  ]);

  let activeAdminsCount = cpAdminsRes.count ?? 0;
  if (cpAdminsRes.error && isMissingSchemaOrRelation(cpAdminsRes.error)) {
    const pubAdminsRes = await getPlatformTable(adminClient, "platform_admins", false)
      .select("id", { count: "exact", head: true })
      .eq("status", "active");
    activeAdminsCount = pubAdminsRes.count ?? 0;
  }

  return {
    organizationsCount: organizationsCount ?? 0,
    activeAdminsCount,
  };
}
