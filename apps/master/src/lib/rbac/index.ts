import { randomUUID } from "crypto";
import { getMasterAdminSession } from "../auth/actions";
import { createAdminClient } from "../supabase/server";
import { cpQuery } from "../supabase/control-plane";

export interface AdminCriticalCheckParams {
  email: string;
  mfa_verified: boolean;
}

/**
 * Validates that an administrator has completed MFA TOTP verification (AAL2).
 * Required for critical operations: provisioning, tenant suspension, schema updates.
 */
export function executeAdminCriticalAction(admin: AdminCriticalCheckParams) {
  if (!admin.mfa_verified) {
    throw new Error("AAL2_REQUIRED: Operação crítica requer step-up MFA TOTP");
  }
  return {
    success: true,
    authorizedAdmin: admin.email,
    verifiedAt: new Date().toISOString(),
  };
}

/**
 * Server-side guard to verify current caller is an authenticated, active Master Admin with AAL2 MFA verified.
 */
export async function requireMasterAdmin() {
  const { user, admin, mfaVerified } = await getMasterAdminSession();

  if (!user) {
    throw new Error("UNAUTHORIZED: Sessão de administrador não encontrada.");
  }

  if (!admin) {
    throw new Error("FORBIDDEN: Usuário autenticado não é administrador ativo da plataforma.");
  }

  if (!mfaVerified) {
    throw new Error("AAL2_REQUIRED: Operação crítica requer step-up MFA TOTP");
  }

  return {
    user,
    admin,
    mfaVerified,
  };
}

export interface PlatformAuditLogParams {
  actorAdminId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  tenantId?: string | null;
  result?: "success" | "denied" | "failure";
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Records an append-only platform audit entry in the Control Plane database.
 */
export async function logPlatformAuditEvent(params: PlatformAuditLogParams) {
  try {
    const adminClient = await createAdminClient();
    const { error } = await cpQuery(adminClient, "platform_audit_events", (t) =>
      t.insert({
        actor_admin_id: params.actorAdminId || null,
        action: params.action,
        resource_type: params.resourceType,
        resource_id: params.resourceId || null,
        tenant_id: params.tenantId || null,
        request_id: `req_${randomUUID().slice(0, 12)}`,
        result: params.result || "success",
        reason: params.reason || null,
        metadata_minimized: params.metadata || {},
      })
    );

    if (error) {
      console.warn("Falha ao registrar auditoria de plataforma:", error.message);
    }
  } catch (err: unknown) {
    console.warn("Audit logger error:", err instanceof Error ? err.message : err);
  }
}
