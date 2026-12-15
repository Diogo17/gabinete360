import { randomUUID } from "crypto";
import { createAdminClient, createClient } from "./server";
import { findActiveMasterAdmin, type ActiveMasterAdmin } from "../auth/master-admin";

export function isMissingSchemaOrRelation(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (
    err.code === "PGRST106" ||
    err.code === "PGRST205" ||
    err.code === "42P01" ||
    err.code === "3F000"
  ) {
    return true;
  }
  const msg = (err.message || "").toLowerCase();
  return msg.includes("control_plane") || msg.includes("does not exist") || msg.includes("schema");
}

export async function cpQuery<T = any>(
  adminClient: any,
  table: string,
  executor: (tableRef: any) => Promise<{ data: T | null; error: any; count?: number | null }>
): Promise<{ data: T | null; error: any; count?: number | null; schema: "control_plane" | "public" }> {
  const cpRes = await executor(adminClient.schema("control_plane").from(table));
  if (!cpRes.error) {
    return { ...cpRes, schema: "control_plane" };
  }
  if (!isMissingSchemaOrRelation(cpRes.error)) {
    return { ...cpRes, schema: "control_plane" };
  }
  const pubRes = await executor(adminClient.from(table));
  if (
    cpRes.error?.code === "PGRST106" &&
    pubRes.error &&
    isMissingSchemaOrRelation(pubRes.error)
  ) {
    return {
      ...pubRes,
      error: {
        ...pubRes.error,
        message:
          "Schema 'control_plane' não está exposto na Data API do Supabase (PGRST106). Adicione 'control_plane' em Project Settings -> Data API -> Exposed schemas.",
      },
      schema: "public",
    };
  }
  return { ...pubRes, schema: "public" };
}

export interface VerifiedMasterContext {
  userId: string;
  admin: ActiveMasterAdmin;
  adminClient: Awaited<ReturnType<typeof createAdminClient>>;
}

function hasPerm(admin: ActiveMasterAdmin, requiredPermission?: string): boolean {
  if (!requiredPermission) return true;
  if (
    admin.roleKeys?.includes("super_admin") ||
    admin.roleKeys?.includes("platform_super_admin") ||
    admin.permissions?.includes("*")
  ) {
    return true;
  }
  return Boolean(admin.permissions?.includes(requiredPermission));
}

export async function requireVerifiedMasterContext(requiredPermission?: string): Promise<
  { ok: true; ctx: VerifiedMasterContext } | { ok: false; error: string }
> {
  const userClient = await createClient();
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user) {
    return { ok: false, error: "Sessão administrativa não autenticada." };
  }

  const adminCheck = await findActiveMasterAdmin(user.id);
  if (!adminCheck.configured) {
    return { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY ausente no servidor Control Plane." };
  }
  if (!adminCheck.admin) {
    return { ok: false, error: "Acesso negado: operador não cadastrado como administrador ativo." };
  }

  const { data: aalData } = await userClient.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalData?.currentLevel !== "aal2") {
    return {
      ok: false,
      error: "AAL2_REQUIRED: Verificação MFA TOTP obrigatória para operar o Control Plane.",
    };
  }

  const adminClient = await createAdminClient();

  if (requiredPermission && !hasPerm(adminCheck.admin, requiredPermission)) {
    await cpQuery(adminClient, "platform_audit_events", (t) =>
      t.insert({
        actor_admin_id: adminCheck.admin!.id,
        action: "rbac.permission_denied",
        resource_type: "control_plane_action",
        request_id: `req_${randomUUID().slice(0, 12)}`,
        result: "denied",
        reason: `Permissão ausente: ${requiredPermission}`,
        metadata_minimized: {
          primary_role: adminCheck.admin!.primaryRole,
          required_permission: requiredPermission,
        },
      })
    ).catch(() => {});

    return {
      ok: false,
      error: `Acesso negado: seu perfil (${adminCheck.admin.primaryRole}) não possui permissão (${requiredPermission}).`,
    };
  }

  return {
    ok: true,
    ctx: {
      userId: user.id,
      admin: adminCheck.admin,
      adminClient,
    },
  };
}
