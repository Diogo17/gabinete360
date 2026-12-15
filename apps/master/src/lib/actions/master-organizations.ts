"use server";

import { revalidatePath } from "next/cache";
import { cpQuery, requireVerifiedMasterContext } from "../supabase/control-plane";
import { MASTER_PERMISSIONS, logPlatformAuditEvent } from "../rbac";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CLIENT_ROLES = new Set([
  "owner",
  "admin",
  "parliamentarian",
  "chief_of_staff",
  "advisor",
  "staff",
  "intern",
]);

export async function archiveOrDeleteOrganizationAction(
  organizationId: string,
  mode: "suspend" | "activate" | "delete",
  confirmSlug?: string
) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false as const, error: "Organização inválida." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { data: org, error: orgErr } = await adminClient
    .from("organizations")
    .select("*")
    .eq("id", organizationId)
    .maybeSingle();

  if (orgErr || !org) {
    return { success: false as const, error: "Organização não localizada." };
  }

  if (mode === "suspend" || mode === "activate") {
    const nextStatus = mode === "suspend" ? "suspended" : "active";
    const { error } = await adminClient
      .from("organizations")
      .update({ status: nextStatus })
      .eq("id", organizationId);
    if (error) return { success: false as const, error: error.message };

    await logPlatformAuditEvent({
      actorAdminId: admin.id,
      action: mode === "suspend" ? "organization.suspend" : "organization.activate",
      resourceType: "organizations",
      resourceId: organizationId,
      tenantId: org.platform_tenant_id || null,
      metadata: { slug: org.slug, status: nextStatus },
    });

    revalidatePath("/organizacoes");
    revalidatePath("/");
    return { success: true as const };
  }

  if ((confirmSlug || "").trim().toLowerCase() !== String(org.slug).toLowerCase()) {
    return {
      success: false as const,
      error: `Confirme a exclusão digitando exatamente o slug "${org.slug}".`,
    };
  }

  // Desvincula referência no tenant caso exista antes da remoção
  if (org.platform_tenant_id) {
    await cpQuery(adminClient, "platform_tenants", (t) =>
      t.update({ external_runtime_org_id: null }).eq("external_runtime_org_id", organizationId)
    );
  }

  const { error: delErr } = await adminClient
    .from("organizations")
    .delete()
    .eq("id", organizationId);

  if (delErr) {
    return { success: false as const, error: delErr.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "organization.delete",
    resourceType: "organizations",
    resourceId: organizationId,
    tenantId: org.platform_tenant_id || null,
    metadata: { deleted_slug: org.slug, deleted_name: org.name },
  });

  revalidatePath("/organizacoes");
  revalidatePath("/clientes");
  revalidatePath("/");
  return { success: true as const };
}

export async function upsertWorkspaceAction(input: {
  id?: string;
  organizationId: string;
  name: string;
  kind: "cabinet" | "presidency" | "leadership" | "committee";
  status: "active" | "suspended";
}) {
  if (!UUID_REGEX.test(input.organizationId) || input.name.trim().length < 2) {
    return { success: false as const, error: "Organização ou nome do workspace inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const payload = {
    organization_id: input.organizationId,
    name: input.name.trim(),
    kind: input.kind,
    status: input.status,
  };

  const query =
    input.id && UUID_REGEX.test(input.id)
      ? adminClient
          .from("workspaces")
          .update(payload)
          .eq("id", input.id)
          .eq("organization_id", input.organizationId)
          .select("*")
          .single()
      : adminClient.from("workspaces").insert(payload).select("*").single();

  const { data, error } = await query;
  if (error) return { success: false as const, error: error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: input.id ? "workspace.update" : "workspace.create",
    resourceType: "workspaces",
    resourceId: data?.id,
    metadata: payload,
  });

  revalidatePath("/organizacoes");
  return { success: true as const, data };
}

export async function deleteWorkspaceAction(organizationId: string, workspaceId: string) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(workspaceId)) {
    return { success: false as const, error: "Identificador inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { count } = await adminClient
    .from("workspaces")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId);

  if ((count ?? 0) <= 1) {
    return {
      success: false as const,
      error: "A organização deve manter ao menos um workspace operacional ativo.",
    };
  }

  const { error } = await adminClient
    .from("workspaces")
    .delete()
    .eq("id", workspaceId)
    .eq("organization_id", organizationId);

  if (error) return { success: false as const, error: error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "workspace.delete",
    resourceType: "workspaces",
    resourceId: workspaceId,
    metadata: { organization_id: organizationId },
  });

  revalidatePath("/organizacoes");
  return { success: true as const };
}

export async function upsertDepartmentAction(input: {
  id?: string;
  organizationId: string;
  workspaceId: string;
  name: string;
  kind: string;
  status: "active" | "inactive";
}) {
  if (
    !UUID_REGEX.test(input.organizationId) ||
    !UUID_REGEX.test(input.workspaceId) ||
    input.name.trim().length < 2
  ) {
    return { success: false as const, error: "Dados inválidos para departamento." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const payload = {
    organization_id: input.organizationId,
    workspace_id: input.workspaceId,
    name: input.name.trim(),
    kind: input.kind.trim() || "administrative",
    status: input.status,
  };

  const query =
    input.id && UUID_REGEX.test(input.id)
      ? adminClient
          .from("departments")
          .update(payload)
          .eq("id", input.id)
          .eq("organization_id", input.organizationId)
          .select("*")
          .single()
      : adminClient.from("departments").insert(payload).select("*").single();

  const { data, error } = await query;
  if (error) return { success: false as const, error: error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: input.id ? "department.update" : "department.create",
    resourceType: "departments",
    resourceId: data?.id,
    metadata: payload,
  });

  revalidatePath("/organizacoes");
  return { success: true as const, data };
}

export async function deleteDepartmentAction(organizationId: string, departmentId: string) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(departmentId)) {
    return { success: false as const, error: "Identificador inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { error } = await adminClient
    .from("departments")
    .delete()
    .eq("id", departmentId)
    .eq("organization_id", organizationId);

  if (error) return { success: false as const, error: error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "department.delete",
    resourceType: "departments",
    resourceId: departmentId,
    metadata: { organization_id: organizationId },
  });

  revalidatePath("/organizacoes");
  return { success: true as const };
}

export async function listOrganizationMembersAction(organizationId: string) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false as const, error: "Organização inválida." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const [memRes, usersRes] = await Promise.all([
    adminClient
      .from("memberships")
      .select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: true }),
    adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  if (memRes.error) return { success: false as const, error: memRes.error.message };

  const userIds = (memRes.data ?? []).map((m: any) => m.user_id).filter(Boolean);
  const { data: profiles } = userIds.length
    ? await adminClient.from("profiles").select("*").in("user_id", userIds)
    : { data: [] };

  const profileMap = new Map((profiles ?? []).map((p: any) => [p.user_id, p]));
  const authUserMap = new Map((usersRes.data?.users ?? []).map((u) => [u.id, u]));

  const members = (memRes.data ?? []).map((m: any) => {
    const prof: any = profileMap.get(m.user_id);
    const authUser = authUserMap.get(m.user_id);
    return {
      id: m.id,
      organization_id: m.organization_id,
      user_id: m.user_id,
      role: m.role,
      status: m.status,
      joined_at: m.joined_at,
      created_at: m.created_at,
      display_name: prof?.display_name || authUser?.user_metadata?.display_name || "Usuário",
      institutional_role: prof?.institutional_role || m.role,
      phone: prof?.phone || "",
      email: authUser?.email || "—",
      last_sign_in_at: authUser?.last_sign_in_at || null,
    };
  });

  return { success: true as const, data: members };
}

export async function addOrInviteClientMemberAction(input: {
  organizationId: string;
  displayName: string;
  email: string;
  role: string;
  roleTitle?: string;
  phone?: string;
  password?: string;
}) {
  if (!UUID_REGEX.test(input.organizationId)) {
    return { success: false as const, error: "Organização inválida." };
  }
  const cleanName = input.displayName.trim();
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanRole = CLIENT_ROLES.has(input.role) ? input.role : "advisor";

  if (cleanName.length < 2 || !EMAIL_REGEX.test(cleanEmail)) {
    return { success: false as const, error: "Informe nome completo e e-mail válido." };
  }
  if (input.password && input.password.trim().length > 0 && input.password.trim().length < 8) {
    return { success: false as const, error: "A senha inicial deve ter no mínimo 8 caracteres." };
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const usersRes = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const existingUser = usersRes.data?.users?.find(
    (u) => (u.email || "").toLowerCase() === cleanEmail
  );

  let targetUserId: string | null = existingUser?.id || null;
  let memberStatus: "active" | "invited" = "active";

  if (!targetUserId) {
    if (input.password && input.password.trim().length >= 8) {
      const created = await adminClient.auth.admin.createUser({
        email: cleanEmail,
        password: input.password.trim(),
        email_confirm: true,
        user_metadata: {
          display_name: cleanName,
          institutional_role: input.roleTitle?.trim() || cleanRole,
        },
      });
      if (created.error || !created.data?.user?.id) {
        return {
          success: false as const,
          error: created.error?.message || "Erro ao criar conta de acesso do membro.",
        };
      }
      targetUserId = created.data.user.id;
      memberStatus = "active";
    } else {
      const invited = await adminClient.auth.admin.inviteUserByEmail(cleanEmail, {
        data: {
          display_name: cleanName,
          institutional_role: input.roleTitle?.trim() || cleanRole,
        },
      });
      if (invited.error || !invited.data?.user?.id) {
        return {
          success: false as const,
          error: invited.error?.message || "Erro ao enviar convite por e-mail.",
        };
      }
      targetUserId = invited.data.user.id;
      memberStatus = "invited";
    }
  } else if (input.password && input.password.trim().length >= 8) {
    await adminClient.auth.admin.updateUserById(targetUserId, {
      password: input.password.trim(),
      email_confirm: true,
    });
  }

  const nowIso = new Date().toISOString();
  await adminClient.from("profiles").upsert({
    user_id: targetUserId,
    display_name: cleanName,
    institutional_role: input.roleTitle?.trim() || cleanRole,
    phone: input.phone?.trim() || null,
    updated_at: nowIso,
  });

  const { data: existingMem } = await adminClient
    .from("memberships")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("user_id", targetUserId)
    .maybeSingle();

  const memMut = existingMem?.id
    ? await adminClient
        .from("memberships")
        .update({
          role: cleanRole,
          status: memberStatus,
          joined_at: memberStatus === "active" ? nowIso : null,
        })
        .eq("id", existingMem.id)
        .select("*")
        .single()
    : await adminClient
        .from("memberships")
        .insert({
          organization_id: input.organizationId,
          user_id: targetUserId,
          role: cleanRole,
          status: memberStatus,
          joined_at: memberStatus === "active" ? nowIso : null,
        })
        .select("*")
        .single();

  if (memMut.error) {
    return { success: false as const, error: memMut.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "organization.member.upsert",
    resourceType: "memberships",
    resourceId: memMut.data?.id,
    metadata: {
      organization_id: input.organizationId,
      email: cleanEmail,
      role: cleanRole,
      status: memberStatus,
    },
  });

  revalidatePath("/organizacoes");
  return { success: true as const, data: memMut.data };
}

export async function updateClientMemberAction(
  organizationId: string,
  membershipId: string,
  input: {
    role?: string;
    status?: "active" | "suspended" | "invited";
    displayName?: string;
    roleTitle?: string;
    phone?: string;
    newPassword?: string;
  }
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(membershipId)) {
    return { success: false as const, error: "Identificador inválido." };
  }
  if (input.newPassword && input.newPassword.trim().length > 0 && input.newPassword.trim().length < 8) {
    return { success: false as const, error: "A nova senha deve ter no mínimo 8 caracteres." };
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { data: currentMem } = await adminClient
    .from("memberships")
    .select("*")
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!currentMem) {
    return { success: false as const, error: "Vínculo do membro não encontrado." };
  }

  const updateFields: Record<string, unknown> = {};
  if (input.role && CLIENT_ROLES.has(input.role)) {
    updateFields.role = input.role;
  }
  if (input.status) {
    updateFields.status = input.status;
    if (input.status === "active" && !currentMem.joined_at) {
      updateFields.joined_at = new Date().toISOString();
    }
  }

  if (Object.keys(updateFields).length > 0) {
    const { error: updErr } = await adminClient
      .from("memberships")
      .update(updateFields)
      .eq("id", membershipId)
      .eq("organization_id", organizationId);
    if (updErr) return { success: false as const, error: updErr.message };
  }

  if (input.displayName || input.roleTitle || input.phone !== undefined) {
    await adminClient
      .from("profiles")
      .update({
        ...(input.displayName ? { display_name: input.displayName.trim() } : {}),
        ...(input.roleTitle ? { institutional_role: input.roleTitle.trim() } : {}),
        ...(input.phone !== undefined ? { phone: input.phone.trim() || null } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", currentMem.user_id);
  }

  if (input.newPassword && input.newPassword.trim().length >= 8) {
    const pwRes = await adminClient.auth.admin.updateUserById(currentMem.user_id, {
      password: input.newPassword.trim(),
    });
    if (pwRes.error) return { success: false as const, error: pwRes.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "organization.member.update",
    resourceType: "memberships",
    resourceId: membershipId,
    metadata: {
      organization_id: organizationId,
      role: input.role,
      status: input.status,
      password_reset: Boolean(input.newPassword),
    },
  });

  revalidatePath("/organizacoes");
  return { success: true as const };
}

export async function removeClientMemberAction(organizationId: string, membershipId: string) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(membershipId)) {
    return { success: false as const, error: "Identificador inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { error } = await adminClient
    .from("memberships")
    .delete()
    .eq("id", membershipId)
    .eq("organization_id", organizationId);

  if (error) return { success: false as const, error: error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "organization.member.remove",
    resourceType: "memberships",
    resourceId: membershipId,
    metadata: { organization_id: organizationId },
  });

  revalidatePath("/organizacoes");
  return { success: true as const };
}

export async function sendClientPasswordResetAction(email: string, organizationId?: string) {
  if (!EMAIL_REGEX.test(email.trim())) {
    return { success: false as const, error: "E-mail inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const cleanEmail = email.trim().toLowerCase();
  const { error } = await adminClient.auth.resetPasswordForEmail(cleanEmail);
  if (error) return { success: false as const, error: error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "organization.member.password_reset_email",
    resourceType: "memberships",
    metadata: { email: cleanEmail, organization_id: organizationId || null },
  });

  return { success: true as const, message: `Link de redefinição enviado para ${cleanEmail}.` };
}
