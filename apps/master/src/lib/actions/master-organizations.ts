"use server";

import { revalidatePath } from "next/cache";
import { assertPasswordSecurity } from "@gabinete360/types";
import { cpQuery, requireVerifiedMasterContext } from "../supabase/control-plane";
import { MASTER_PERMISSIONS, logPlatformAuditEvent } from "../rbac";
import {
  deleteOperationalOrganizationCascade,
  syncOrganizationOperationalStatus,
} from "./provision-helpers";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CLIENT_ROLES = new Set([
  "parliamentarian",
  "chief_of_staff",
  "staff",
  "advisor",
  "intern",
  "owner",
  "admin",
  "president",
  "mesa_secretary",
  "session_operator",
  "councilor",
  "councilor_advisor",
  "legislative_clerk",
  "legal_counsel",
]);

function normalizeClientRole(role?: string | null): string {
  const raw = (role || "").trim().toLowerCase();
  return CLIENT_ROLES.has(raw) ? raw : "advisor";
}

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
    await syncOrganizationOperationalStatus(adminClient, organizationId, nextStatus);

    if (org.platform_tenant_id) {
      await cpQuery(adminClient, "platform_tenants", (t) =>
        t
          .update({
            status: nextStatus,
            updated_at: new Date().toISOString(),
          })
          .eq("id", org.platform_tenant_id)
      );
    }

    await logPlatformAuditEvent({
      actorAdminId: admin.id,
      action: mode === "suspend" ? "organization.suspend" : "organization.activate",
      resourceType: "organizations",
      resourceId: organizationId,
      tenantId: org.platform_tenant_id || null,
      metadata: { slug: org.slug, status: nextStatus },
    });

    revalidatePath("/organizacoes");
    revalidatePath("/clientes");
    revalidatePath("/");
    return { success: true as const };
  }

  if ((confirmSlug || "").trim().toLowerCase() !== String(org.slug).toLowerCase()) {
    return {
      success: false as const,
      error: `Confirme a exclusão digitando exatamente o slug "${org.slug}".`,
    };
  }

  const cascade = await deleteOperationalOrganizationCascade(adminClient, organizationId);
  if (!cascade.ok) {
    return { success: false as const, error: cascade.error || "Não foi possível excluir a organização." };
  }

  // Atualiza referência no tenant caso exista após exclusão operacional
  if (org.platform_tenant_id) {
    await cpQuery(adminClient, "platform_tenants", (t) =>
      t
        .update({
          external_runtime_org_id: null,
          status: "archived",
          lifecycle_state: "archived",
          updated_at: new Date().toISOString(),
        })
        .eq("id", org.platform_tenant_id)
    );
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
  status: "active" | "inactive" | "suspended";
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
    status: input.status === "active" ? "active" : "inactive",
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
  seatNumber?: number | null;
  party?: string;
  registrationNumber?: string;
}) {
  if (!UUID_REGEX.test(input.organizationId)) {
    return { success: false as const, error: "Organização inválida." };
  }
  const cleanName = input.displayName.trim();
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanRole = normalizeClientRole(input.role);

  if (cleanName.length < 2 || !EMAIL_REGEX.test(cleanEmail)) {
    return { success: false as const, error: "Informe nome completo e e-mail válido." };
  }
  if (input.password && input.password.trim().length > 0) {
    const pwSec = await assertPasswordSecurity(input.password.trim());
    if (!pwSec.ok) {
      return { success: false as const, error: pwSec.error || "A senha inicial foi rejeitada pela política de segurança." };
    }
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { data: foundUserId } = await adminClient.rpc("find_auth_user_id_by_email", {
    p_email: cleanEmail,
  });
  let targetUserId: string | null = typeof foundUserId === "string" ? foundUserId : null;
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

  // Sincronização automática caso adicione um vereador diretamente pela Câmara no Master
  if (cleanRole === "councilor" || cleanRole === "parliamentarian") {
    const { data: orgInfo } = await adminClient
      .from("organizations")
      .select("id, kind, parent_chamber_org_id")
      .eq("id", input.organizationId)
      .maybeSingle();

    const targetChamberId =
      orgInfo?.kind === "chamber" ? orgInfo.id : orgInfo?.parent_chamber_org_id || null;

    if (targetChamberId) {
      if (orgInfo?.kind === "individual") {
        const { data: existingChamberMem } = await adminClient
          .from("memberships")
          .select("role, status")
          .eq("organization_id", targetChamberId)
          .eq("user_id", targetUserId)
          .maybeSingle();
        const preserveRole =
          existingChamberMem?.role === "president" ||
          existingChamberMem?.role === "parliamentarian" ||
          existingChamberMem?.role === "owner";
        const nextChamberStatus =
          memberStatus === "active" || existingChamberMem?.status === "active"
            ? "active"
            : memberStatus;

        await adminClient.from("memberships").upsert(
          {
            organization_id: targetChamberId,
            user_id: targetUserId,
            role: preserveRole ? existingChamberMem!.role : "councilor",
            status: nextChamberStatus,
            joined_at: nextChamberStatus === "active" ? new Date().toISOString() : null,
          },
          { onConflict: "organization_id,user_id" }
        );
      }

      const { data: leg } = await adminClient
        .from("chamber_legislatures")
        .select("id, starts_on")
        .eq("chamber_organization_id", targetChamberId)
        .eq("status", "active")
        .is("deleted_at", null)
        .order("starts_on", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (leg?.id) {
        const { data: existingCouncilor } = await adminClient
          .from("chamber_councilors")
          .select("id")
          .eq("legislature_id", leg.id)
          .eq("user_id", targetUserId)
          .is("deleted_at", null)
          .maybeSingle();

        if (!existingCouncilor?.id) {
          const { error: couInsErr } = await adminClient.from("chamber_councilors").insert({
            chamber_organization_id: targetChamberId,
            legislature_id: leg.id,
            cabinet_organization_id: orgInfo?.kind === "individual" ? orgInfo.id : null,
            user_id: targetUserId,
            seat_number: input.seatNumber && input.seatNumber > 0 ? input.seatNumber : null,
            full_name: cleanName,
            parliamentary_name: cleanName,
            party: input.party?.trim() || null,
            registration_number: input.registrationNumber?.trim() || null,
            phone: input.phone?.trim() || null,
            institutional_email: cleanEmail,
            mandate_status: "titular",
            is_voting_active: memberStatus === "active",
            joined_on: leg.starts_on || "2025-01-01",
          });
          if (couInsErr) {
            return { success: false as const, error: couInsErr.message };
          }
        }
      }
    }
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
  if (input.newPassword && input.newPassword.trim().length > 0) {
    const pwSec = await assertPasswordSecurity(input.newPassword.trim());
    if (!pwSec.ok) {
      return { success: false as const, error: pwSec.error || "A nova senha foi rejeitada pela política de segurança." };
    }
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
  if (input.role) {
    updateFields.role = normalizeClientRole(input.role);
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

    if (input.status && currentMem.user_id) {
      const { data: orgInfo } = await adminClient
        .from("organizations")
        .select("id, kind, parent_chamber_org_id")
        .eq("id", organizationId)
        .maybeSingle();
      const targetChamberId =
        orgInfo?.kind === "chamber" ? orgInfo.id : orgInfo?.parent_chamber_org_id || null;
      if (targetChamberId) {
        await adminClient
          .from("chamber_councilors")
          .update({
            is_voting_active: input.status === "active",
            updated_at: new Date().toISOString(),
          })
          .eq("chamber_organization_id", targetChamberId)
          .eq("user_id", currentMem.user_id)
          .is("deleted_at", null);
      }
    }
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
  const { data: currentMem } = await adminClient
    .from("memberships")
    .select("user_id, role")
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  const { error } = await adminClient
    .from("memberships")
    .delete()
    .eq("id", membershipId)
    .eq("organization_id", organizationId);

  if (error) return { success: false as const, error: error.message };

  if (currentMem?.user_id) {
    await adminClient
      .from("chamber_councilors")
      .update({ is_voting_active: false, updated_at: new Date().toISOString() })
      .eq("chamber_organization_id", organizationId)
      .eq("user_id", currentMem.user_id)
      .is("deleted_at", null);
  }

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

export async function getOrganizationPortalProfileAction(organizationId: string) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false as const, error: "Organização inválida." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const [orgRes, profRes] = await Promise.all([
    adminClient.from("organizations").select("*").eq("id", organizationId).maybeSingle(),
    adminClient.from("parliamentary_profiles").select("*").eq("organization_id", organizationId).maybeSingle(),
  ]);

  if (orgRes.error || !orgRes.data) {
    return { success: false as const, error: "Organização não encontrada." };
  }

  return {
    success: true as const,
    organization: orgRes.data,
    profile: profRes.data ?? null,
  };
}

export async function upsertOrganizationPortalProfileAction(
  organizationId: string,
  input: {
    portal_slug: string;
    portal_enabled: boolean;
    cabinet_name: string;
    legislator_name: string;
    full_name?: string;
    party?: string;
    jurisdiction: "municipal" | "state" | "federal";
    institution_type: "city_council" | "state_assembly" | "house" | "senate";
    parliamentary_role: "vereador" | "deputado_estadual" | "deputado_federal" | "senador";
    municipality: string;
    state: string;
    district?: string;
    legislature_number?: string;
    chamber_name: string;
    office_address?: string;
    official_email?: string;
    official_phone?: string;
    official_site?: string;
    bio_headline?: string;
    biography?: string;
  }
) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false as const, error: "Organização inválida." };
  }
  const cleanSlug = input.portal_slug.trim().toLowerCase();
  if (!/^[a-z0-9-]{3,80}$/.test(cleanSlug)) {
    return { success: false as const, error: "Slug do portal inválido (mín. 3 caracteres alfanuméricos ou hífen)." };
  }
  if (input.cabinet_name.trim().length < 3 || input.legislator_name.trim().length < 2) {
    return { success: false as const, error: "Informe o nome do gabinete e do parlamentar/titular." };
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { data: existing } = await adminClient
    .from("parliamentary_profiles")
    .select("id")
    .eq("organization_id", organizationId)
    .maybeSingle();

  const { data: conflict } = await adminClient
    .from("parliamentary_profiles")
    .select("id, organization_id")
    .eq("portal_slug", cleanSlug)
    .neq("organization_id", organizationId)
    .maybeSingle();

  if (conflict?.id) {
    return { success: false as const, error: "Este slug público já está em uso por outro gabinete/câmara." };
  }

  const nowIso = new Date().toISOString();
  const payload = {
    organization_id: organizationId,
    portal_slug: cleanSlug,
    portal_enabled: input.portal_enabled,
    cabinet_name: input.cabinet_name.trim(),
    legislator_name: input.legislator_name.trim(),
    full_name: input.full_name?.trim() || input.legislator_name.trim(),
    party: input.party?.trim() || null,
    jurisdiction: input.jurisdiction,
    institution_type: input.institution_type,
    parliamentary_role: input.parliamentary_role,
    municipality: input.municipality.trim(),
    state: input.state.trim().toUpperCase().slice(0, 4),
    district: input.district?.trim() || null,
    legislature_number: input.legislature_number?.trim() || null,
    chamber_name: input.chamber_name.trim(),
    office_address: input.office_address?.trim() || null,
    official_email: input.official_email?.trim() || null,
    official_phone: input.official_phone?.trim() || null,
    official_site: input.official_site?.trim() || null,
    bio_headline: input.bio_headline?.trim() || null,
    biography: input.biography?.trim() || null,
    status: "active",
    updated_at: nowIso,
  };

  const { data, error } = existing?.id
    ? await adminClient
        .from("parliamentary_profiles")
        .update(payload)
        .eq("id", existing.id)
        .select("*")
        .single()
    : await adminClient.from("parliamentary_profiles").insert(payload).select("*").single();

  if (error) return { success: false as const, error: error.message };

  await adminClient
    .from("organizations")
    .update({
      parliamentarian_name: payload.legislator_name,
      municipality: payload.municipality,
      state: payload.state,
    })
    .eq("id", organizationId);

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "organization.portal_profile.upsert",
    resourceType: "parliamentary_profiles",
    resourceId: data?.id || organizationId,
    metadata: { organization_id: organizationId, portal_slug: cleanSlug, portal_enabled: input.portal_enabled },
  });

  revalidatePath("/organizacoes");
  return { success: true as const, data };
}

export async function updateChamberStructureAction(
  organizationId: string,
  input: {
    legislatureId?: string | null;
    totalSeats: number;
    legislatureName?: string;
    startsOn?: string;
    endsOn?: string;
    includeVice2: boolean;
    mesaTermYears?: 1 | 2;
    allowMesaReelection?: boolean;
  }
) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false as const, error: "Organização inválida." };
  }
  const seats = Number(input.totalSeats);
  if (!Number.isInteger(seats) || seats < 5 || seats > 100) {
    return { success: false as const, error: "Total de cadeiras deve estar entre 5 e 100." };
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { data: orgRow } = await adminClient
    .from("organizations")
    .select("id, name, slug, kind, municipality")
    .eq("id", organizationId)
    .maybeSingle();

  if (!orgRow || orgRow.kind !== "chamber") {
    return { success: false as const, error: "Organização não é uma Câmara Municipal." };
  }

  if (input.legislatureId && UUID_REGEX.test(input.legislatureId)) {
    await adminClient
      .from("chamber_legislatures")
      .update({
        total_seats: seats,
        ...(input.legislatureName?.trim() ? { name: input.legislatureName.trim() } : {}),
        ...(input.startsOn ? { starts_on: input.startsOn } : {}),
        ...(input.endsOn ? { ends_on: input.endsOn } : {}),
      })
      .eq("id", input.legislatureId)
      .eq("chamber_organization_id", organizationId);
  } else {
    const { data: activeLeg } = await adminClient
      .from("chamber_legislatures")
      .select("id")
      .eq("chamber_organization_id", organizationId)
      .eq("status", "active")
      .limit(1)
      .maybeSingle();
    if (activeLeg?.id) {
      await adminClient
        .from("chamber_legislatures")
        .update({ total_seats: seats })
        .eq("id", activeLeg.id);
    }
  }

  const { data: currentCfg } = await adminClient
    .from("chamber_governance_configs")
    .select("*")
    .eq("organization_id", organizationId)
    .maybeSingle();

  const baseRoles: any[] =
    Array.isArray(currentCfg?.mesa_roles_config) && currentCfg.mesa_roles_config.length > 0
      ? currentCfg.mesa_roles_config
      : [
          { key: "presidente", label: "Presidente da Câmara", active: true, sort_order: 1, required: true },
          { key: "vice_presidente_1", label: "1º Vice-Presidente", active: true, sort_order: 2 },
          { key: "vice_presidente_2", label: "2º Vice-Presidente", active: input.includeVice2, sort_order: 3 },
          { key: "secretario_1", label: "1º Secretário", active: true, sort_order: 4 },
          { key: "secretario_2", label: "2º Secretário", active: true, sort_order: 5 },
        ];

  const updatedRoles = baseRoles.map((r: any) => {
    if (r.key === "vice_presidente_2") {
      return { ...r, active: input.includeVice2 };
    }
    if (r.key === "vice_presidente_1" && (r.label === "1º Vice-Presidente" || r.label === "Vice-Presidente")) {
      return { ...r, label: input.includeVice2 ? "1º Vice-Presidente" : "Vice-Presidente" };
    }
    return r;
  });

  await adminClient.from("chamber_governance_configs").upsert(
    {
      organization_id: organizationId,
      jurisdiction_key: currentCfg?.jurisdiction_key || String(orgRow.slug),
      mesa_roles_config: updatedRoles,
      mesa_term_years: input.mesaTermYears ?? currentCfg?.mesa_term_years ?? 2,
      allow_mesa_reelection:
        input.allowMesaReelection ?? currentCfg?.allow_mesa_reelection ?? false,
      lom_citation_label:
        currentCfg?.lom_citation_label ||
        (orgRow.municipality ? `Lei Orgânica de ${orgRow.municipality}` : "Lei Orgânica Municipal"),
      ri_citation_label:
        currentCfg?.ri_citation_label || `Regimento Interno — ${orgRow.name}`,
    },
    { onConflict: "organization_id" }
  );

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "organization.chamber_structure.update",
    resourceType: "organizations",
    resourceId: organizationId,
    metadata: { totalSeats: seats, includeVice2: input.includeVice2 },
  });

  revalidatePath("/organizacoes");
  revalidatePath("/clientes");
  return { success: true as const };
}

export async function updateTenantSubscriptionBillingAction(
  tenantId: string,
  input: {
    status: "active" | "trialing" | "past_due" | "cancelled";
    endsAt?: string | null;
    billingRef?: string;
    billingProvider?: string;
  }
) {
  if (!UUID_REGEX.test(tenantId)) {
    return { success: false as const, error: "Tenant inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const subRes = await cpQuery<any>(adminClient, "tenant_subscriptions", (t) =>
    t.select("id").eq("tenant_id", tenantId).order("starts_at", { ascending: false }).limit(1).maybeSingle()
  );

  if (!subRes.data?.id) {
    return { success: false as const, error: "Assinatura do cliente não localizada." };
  }

  const upd = await cpQuery(adminClient, "tenant_subscriptions", (t) =>
    t
      .update({
        status: input.status,
        ends_at: input.endsAt || null,
        billing_provider: input.billingProvider?.trim() || "manual_master",
        external_billing_ref: input.billingRef?.trim() || null,
      })
      .eq("id", subRes.data.id)
  );
  if (upd.error) return { success: false as const, error: upd.error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.subscription.manual_update",
    resourceType: "tenant_subscriptions",
    resourceId: subRes.data.id,
    tenantId,
    metadata: input,
  });

  revalidatePath("/clientes");
  return { success: true as const };
}
