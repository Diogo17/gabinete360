"use server";

import { revalidatePath } from "next/cache";
import { cpQuery, requireVerifiedMasterContext } from "../supabase/control-plane";
import { MASTER_PERMISSIONS, logPlatformAuditEvent } from "../rbac";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function changePlatformAdminRoleAction(adminId: string, roleKey: string) {
  if (!UUID_REGEX.test(adminId) || !roleKey.trim()) {
    return { success: false as const, error: "Administrador ou papel inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ADMINS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const normalizedRole =
    roleKey === "platform_super_admin"
      ? "super_admin"
      : roleKey === "platform_operations"
        ? "platform_ops"
        : roleKey === "platform_auditor"
          ? "platform_viewer"
          : roleKey.trim();

  // Impede remoção do último Super Administrador ativo
  if (normalizedRole !== "super_admin") {
    const [adminsRes, assignRes, rolesRes] = await Promise.all([
      cpQuery<any[]>(adminClient, "platform_admins", (t) => t.select("id, status")),
      cpQuery<any[]>(adminClient, "platform_admin_role_assignments", (t) =>
        t.select("platform_admin_id, role_id").is("revoked_at", null)
      ),
      cpQuery<any[]>(adminClient, "platform_roles", (t) => t.select("id, role_key")),
    ]);

    const superRoleIds = new Set(
      (rolesRes.data ?? [])
        .filter((r: any) => r.role_key === "super_admin" || r.role_key === "platform_super_admin")
        .map((r: any) => r.id)
    );
    const activeAdminIds = new Set(
      (adminsRes.data ?? []).filter((a: any) => a.status === "active").map((a: any) => a.id)
    );
    const activeSuperAdmins = (assignRes.data ?? []).filter(
      (a: any) => activeAdminIds.has(a.platform_admin_id) && superRoleIds.has(a.role_id)
    );

    if (
      activeSuperAdmins.length <= 1 &&
      activeSuperAdmins.some((a: any) => a.platform_admin_id === adminId)
    ) {
      return {
        success: false as const,
        error: "Bloqueado: o sistema precisa manter ao menos um Super Administrador ativo.",
      };
    }
  }

  const roleRes = await cpQuery<any>(adminClient, "platform_roles", (t) =>
    t
      .upsert(
        { role_key: normalizedRole, name: normalizedRole, is_system: true, status: "active" },
        { onConflict: "role_key" }
      )
      .select("id")
      .single()
  );

  if (roleRes.error || !roleRes.data?.id) {
    return { success: false as const, error: roleRes.error?.message || "Papel RBAC não localizado." };
  }

  const nowIso = new Date().toISOString();
  await cpQuery(adminClient, "platform_admin_role_assignments", (t) =>
    t.update({ revoked_at: nowIso }).eq("platform_admin_id", adminId).is("revoked_at", null)
  );

  const insertRes = await cpQuery(adminClient, "platform_admin_role_assignments", (t) =>
    t.insert({
      platform_admin_id: adminId,
      role_id: roleRes.data.id,
      scope_type: "global",
      granted_by: admin.id,
    })
  );

  if (insertRes.error) {
    return { success: false as const, error: insertRes.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "admin.role.change",
    resourceType: "platform_admins",
    resourceId: adminId,
    metadata: { role_key: normalizedRole },
  });

  revalidatePath("/administradores");
  return { success: true as const };
}

export async function deletePlatformAdminAction(adminId: string) {
  if (!UUID_REGEX.test(adminId)) {
    return { success: false as const, error: "Identificador inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ADMINS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  if (adminId === admin.id) {
    return {
      success: false as const,
      error: "Bloqueado: você não pode excluir o seu próprio cadastro administrativo.",
    };
  }

  // Verifica se possui registros de auditoria/eventos com ON DELETE RESTRICT
  const [auditRefs, jitRefs] = await Promise.all([
    cpQuery<any[]>(adminClient, "platform_audit_events", (t) =>
      t.select("id").eq("actor_admin_id", adminId).limit(1)
    ),
    cpQuery<any[]>(adminClient, "support_access_requests", (t) =>
      t.select("id").or(`requested_by.eq.${adminId},approved_by.eq.${adminId}`).limit(1)
    ),
  ]);

  if ((auditRefs.data ?? []).length > 0 || (jitRefs.data ?? []).length > 0) {
    const rev = await cpQuery(adminClient, "platform_admins", (t) =>
      t.update({ status: "revoked" }).eq("id", adminId)
    );
    if (rev.error) return { success: false as const, error: rev.error.message };

    await cpQuery(adminClient, "platform_admin_role_assignments", (t) =>
      t.update({ revoked_at: new Date().toISOString() }).eq("platform_admin_id", adminId).is("revoked_at", null)
    );

    await logPlatformAuditEvent({
      actorAdminId: admin.id,
      action: "admin.revoke_for_history",
      resourceType: "platform_admins",
      resourceId: adminId,
      reason: "Operador possui histórico imutável de auditoria; acesso revogado permanentemente.",
    });

    revalidatePath("/administradores");
    return {
      success: true as const,
      mode: "revoked" as const,
      message: "Operador possui trilhas imutáveis de auditoria: acesso foi revogado permanentemente.",
    };
  }

  await cpQuery(adminClient, "platform_admin_role_assignments", (t) =>
    t.delete().eq("platform_admin_id", adminId)
  );
  const del = await cpQuery(adminClient, "platform_admins", (t) =>
    t.delete().eq("id", adminId)
  );
  if (del.error) return { success: false as const, error: del.error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "admin.delete",
    resourceType: "platform_admins",
    resourceId: adminId,
  });

  revalidatePath("/administradores");
  return { success: true as const, mode: "deleted" as const };
}

export async function resetAdminMfaFactorsAction(adminId: string) {
  if (!UUID_REGEX.test(adminId)) {
    return { success: false as const, error: "Identificador inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ADMINS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const targetRes = await cpQuery<any>(adminClient, "platform_admins", (t) =>
    t.select("id, auth_user_id, email").eq("id", adminId).maybeSingle()
  );

  if (targetRes.error || !targetRes.data?.auth_user_id) {
    return { success: false as const, error: "Operador não localizado no Control Plane." };
  }

  const listFactors = await adminClient.auth.admin.mfa.listFactors({
    userId: targetRes.data.auth_user_id,
  });

  if (listFactors.error) {
    return { success: false as const, error: listFactors.error.message };
  }

  let removedCount = 0;
  for (const factor of listFactors.data?.factors ?? []) {
    const delFactor = await adminClient.auth.admin.mfa.deleteFactor({
      userId: targetRes.data.auth_user_id,
      id: factor.id,
    });
    if (!delFactor.error) removedCount += 1;
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "admin.mfa.reset",
    resourceType: "platform_admins",
    resourceId: adminId,
    metadata: { email: targetRes.data.email, factors_removed: removedCount },
  });

  revalidatePath("/administradores");
  return {
    success: true as const,
    removedCount,
    message:
      removedCount > 0
        ? `${removedCount} fator(es) TOTP removido(s). O operador deverá parear um novo QR Code no próximo acesso.`
        : "Nenhum fator TOTP estava cadastrado para este operador.",
  };
}

export async function resendPlatformAdminInviteAction(adminId: string) {
  if (!UUID_REGEX.test(adminId)) {
    return { success: false as const, error: "Identificador inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ADMINS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const targetRes = await cpQuery<any>(adminClient, "platform_admins", (t) =>
    t.select("id, email, display_name").eq("id", adminId).maybeSingle()
  );

  if (targetRes.error || !targetRes.data?.email) {
    return { success: false as const, error: "Administrador não localizado." };
  }

  const email = String(targetRes.data.email).toLowerCase();
  const res = await adminClient.auth.admin.inviteUserByEmail(email, {
    data: { display_name: targetRes.data.display_name },
  });

  if (res.error && !res.error.message?.toLowerCase().includes("already")) {
    return { success: false as const, error: res.error.message };
  }

  if (res.error) {
    const recovery = await adminClient.auth.resetPasswordForEmail(email);
    if (recovery.error) return { success: false as const, error: recovery.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "admin.invite.resend",
    resourceType: "platform_admins",
    resourceId: adminId,
    metadata: { email },
  });

  return {
    success: true as const,
    message: res.error
      ? `Conta já confirmada no Auth: link de acesso/recuperação enviado para ${email}.`
      : `Novo convite enviado para ${email}.`,
  };
}

export async function getAdminRbacMatrixAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const [rolesRes, permsRes, rpRes] = await Promise.all([
    cpQuery<any[]>(adminClient, "platform_roles", (t) => t.select("*").order("role_key")),
    cpQuery<any[]>(adminClient, "platform_permissions", (t) => t.select("*").order("permission_key")),
    cpQuery<any[]>(adminClient, "platform_role_permissions", (t) => t.select("*")),
  ]);

  return {
    success: true as const,
    data: {
      roles: rolesRes.data ?? [],
      permissions: permsRes.data ?? [],
      rolePermissions: rpRes.data ?? [],
    },
  };
}
