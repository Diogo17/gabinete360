"use server";

import { randomInt } from "crypto";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { DocumentFamily, LegislativeType, QuorumRule } from "@gabinete360/types";
import { assertPasswordSecurity } from "@gabinete360/types";
import { createClient } from "../supabase/server";
import { safeHttpUrl } from "../security/sanitize";
import { citizenSchema, validateForm } from "../validation/schemas";
import { getDocumentMatrixSpec } from "../legislative/document-matrix";
import { checkPlanQuota, requireModuleEnabled } from "../tenant/entitlements";
import { isLeadershipRole } from "../rbac/roles";
import { recordLegislativeHistory, resolveChamberOrgId } from "../legislative/history";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_ROLES = new Set(["parliamentarian", "chief_of_staff", "owner", "admin", "president", "legislative_clerk"]);

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

async function requireOrgMembership(
  supabase: any,
  organizationId: string,
  options?: { adminOnly?: boolean; strictLeadership?: boolean }
): Promise<
  | { ok: true; user: { id: string }; role: string; membershipId: string; isActivePresident: boolean }
  | { ok: false; error: string }
> {
  if (!organizationId || !UUID_REGEX.test(organizationId)) {
    return { ok: false, error: "Organização inválida." };
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return { ok: false, error: "Usuário não autenticado." };
  }

  const { data: membership, error: memError } = await supabase
    .from("memberships")
    .select("id, role, status")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();

  if (memError || !membership) {
    return { ok: false, error: "Acesso negado a esta organização." };
  }

  let isActivePresident = false;
  if (options?.adminOnly || options?.strictLeadership) {
    const { data: govCtx } = await supabase.rpc("get_chamber_governance_context", {
      p_org_id: organizationId,
    });
    isActivePresident = Boolean(govCtx?.caller_is_active_president);
    const canManageChamber = Boolean(govCtx?.caller_can_manage_chamber);

    if (options?.strictLeadership) {
      if (!isLeadershipRole(membership.role, isActivePresident)) {
        return {
          ok: false,
          error: "Permissão insuficiente: ação restrita à Presidência ativa, parlamentar ou chefia de gabinete.",
        };
      }
    } else if (options?.adminOnly && !ADMIN_ROLES.has(membership.role) && !isActivePresident && !canManageChamber) {
      return {
        ok: false,
        error: "Permissão insuficiente: ação restrita ao parlamentar ou chefia de gabinete.",
      };
    }
  }

  return { ok: true, user, role: membership.role, membershipId: membership.id, isActivePresident };
}

async function resolveDefaultWorkspaceId(supabase: any, organizationId: string) {
  const { data } = await supabase
    .from("workspaces")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return data?.id || null;
}

/**
 * Atualiza foto (avatar_url), descrição e link de agenda do gabinete.
 */
export async function updateCabinetProfile(
  organizationId: string,
  data: { avatar_url?: string; description?: string; agenda_sync_url?: string }
) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const safeAvatarUrl = safeHttpUrl(data.avatar_url, { allowRelative: true });
  const safeAgendaUrl = safeHttpUrl(data.agenda_sync_url);

  const { error } = await supabase
    .from("organizations")
    .update({
      avatar_url: safeAvatarUrl,
      description: data.description ?? null,
      agenda_sync_url: safeAgendaUrl,
    })
    .eq("id", organizationId);

  if (error) return { success: false, error: error.message };
  revalidatePath("/");
  revalidatePath("/portal");
  return { success: true };
}

export type DbLegislativeType = LegislativeType;

/**
 * CRUD real de Proposituras Legislativas e Matriz Documental Completa (`public.legislative_items`).
 */
export async function upsertLegislativeItem(
  organizationId: string,
  item: {
    id?: string;
    type: DbLegislativeType;
    document_family?: DocumentFamily;
    quorum_rule?: QuorumRule | null;
    turns_required?: 1 | 2;
    author_councilor_id?: string | null;
    source_pdf_bucket?: string | null;
    source_pdf_path?: string | null;
    source_pdf_hash?: string | null;
    ai_summary?: string | null;
    number: string;
    year?: number;
    title: string;
    summary: string;
    content?: string;
    status?: string;
    protocol_number?: string | null;
    protocol_date?: string | null;
    official_source_url?: string | null;
    authorship?: string | null;
    is_public?: boolean;
    is_featured?: boolean;
  }
) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const user = auth.user;

  if ((item.is_public || item.is_featured) && !ADMIN_ROLES.has(auth.role)) {
    return {
      success: false,
      error: "Apenas o parlamentar, presidente ou chefia pode publicar matérias no Portal Público.",
    };
  }

  const workspaceId = await resolveDefaultWorkspaceId(supabase, organizationId);
  if (!workspaceId) {
    return { success: false, error: "Nenhum workspace ativo encontrado para a organização." };
  }

  const extractedYear =
    item.year ||
    (item.number.match(/\b(20\d{2})\b/)?.[1]
      ? Number(item.number.match(/\b(20\d{2})\b/)![1])
      : new Date().getFullYear());

  const safeOfficialUrl = item.official_source_url ? safeHttpUrl(item.official_source_url) : null;
  if (item.official_source_url && !safeOfficialUrl) {
    return { success: false, error: "URL oficial inválida. Informe um endereço http:// ou https:// válido." };
  }

  const spec = getDocumentMatrixSpec(item.type);
  const admin = getAdminSupabase() ?? supabase;
  const { data: orgInfo } = await supabase
    .from("organizations")
    .select("id, kind, parent_chamber_org_id")
    .eq("id", organizationId)
    .maybeSingle();

  const resolvedChamberId =
    orgInfo?.kind === "chamber"
      ? orgInfo.id
      : orgInfo?.parent_chamber_org_id || null;

  const payload = {
    organization_id: organizationId,
    workspace_id: workspaceId,
    type: item.type,
    document_family: item.document_family ?? spec.family,
    quorum_rule: item.quorum_rule ?? spec.quorum,
    turns_required: item.turns_required ?? spec.turns,
    chamber_organization_id: resolvedChamberId,
    ...(item.author_councilor_id !== undefined ? { author_councilor_id: item.author_councilor_id } : {}),
    ...(item.source_pdf_bucket !== undefined ? { source_pdf_bucket: item.source_pdf_bucket } : {}),
    ...(item.source_pdf_path !== undefined ? { source_pdf_path: item.source_pdf_path } : {}),
    ...(item.source_pdf_hash !== undefined ? { source_pdf_hash: item.source_pdf_hash } : {}),
    ...(item.ai_summary !== undefined ? { ai_summary: item.ai_summary } : {}),
    number: item.number.trim(),
    year: extractedYear,
    title: item.title.trim(),
    summary: item.summary.trim() || item.title.trim(),
    ...(item.content !== undefined ? { content: item.content.trim() } : {}),
    ...(item.protocol_number !== undefined ? { protocol_number: item.protocol_number?.trim() || null } : {}),
    status: item.status || "protocol_submitted",
    protocol_date: item.protocol_date || null,
    official_source_url: safeOfficialUrl,
    authorship: item.authorship || null,
    is_public: item.is_public ?? false,
    is_featured: item.is_featured ?? false,
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  };

  let beforeRow: Record<string, unknown> | null = null;
  if (item.id) {
    const { data: prev } = await admin
      .from("legislative_items")
      .select("id, type, number, year, title, summary, status, is_public")
      .eq("id", item.id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    beforeRow = prev ?? null;
  }

  const { data, error } = item.id
    ? await supabase
        .from("legislative_items")
        .update(payload)
        .eq("id", item.id)
        .eq("organization_id", organizationId)
        .is("deleted_at", null)
        .select("*")
        .single()
    : await supabase
        .from("legislative_items")
        .insert({ ...payload, created_by: user.id })
        .select("*")
        .single();

  if (error) return { success: false, error: error.message };

  if (data?.id) {
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: resolvedChamberId || organizationId,
      organizationId,
      entityType: "legislative_item",
      entityId: String(data.id),
      entityLabel: `${data.number}/${data.year} — ${data.title}`,
      action: item.id ? "updated" : "created",
      summary: item.id
        ? `Propositura atualizada (${data.number}/${data.year} — ${data.title})`
        : `Propositura criada (${data.number}/${data.year} — ${data.title})`,
      beforeSnapshot: beforeRow,
      afterSnapshot: {
        type: data.type,
        number: data.number,
        year: data.year,
        title: data.title,
        status: data.status,
        is_public: data.is_public,
      },
      actorUserId: user.id,
    });
  }

  if (data?.id && spec.defaultChecklists.length > 0) {
    await supabase.from("document_checklists").upsert(
      spec.defaultChecklists.map((chk) => ({
        organization_id: organizationId,
        legislative_item_id: data.id,
        item_key: chk.itemKey,
        label: chk.label,
        legal_basis: chk.legalBasis,
        is_required: chk.isRequired,
      })),
      { onConflict: "legislative_item_id,item_key", ignoreDuplicates: true }
    );
  }

  if (data?.id && item.content && item.content.trim().length > 0) {
    const { data: latestVer } = await supabase
      .from("document_versions")
      .select("version_number")
      .eq("document_id", data.id)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    await supabase.from("document_versions").insert({
      document_id: data.id,
      organization_id: organizationId,
      version_number: Number(latestVer?.version_number || 0) + 1,
      content: item.content.trim(),
      created_by: user.id,
    });
  }
  revalidatePath("/legislativo");
  revalidatePath("/legislativo/modelos");
  revalidatePath("/portal");
  revalidatePath("/portal/legislativo");
  return { success: true, data };
}

export async function listDocumentChecklistsAction(
  organizationId: string,
  legislativeItemId: string
) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error, data: [] };
  }
  const { data, error } = await supabase
    .from("document_checklists")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("legislative_item_id", legislativeItemId)
    .order("is_required", { ascending: false })
    .order("created_at", { ascending: true });

  if (error) return { success: false, error: error.message, data: [] };
  return { success: true, data: data ?? [] };
}

export async function toggleDocumentChecklistItemAction(
  organizationId: string,
  checklistId: string,
  isSatisfied: boolean,
  options?: { notes?: string; attachmentBucket?: string; attachmentPath?: string }
) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const { error } = await supabase
    .from("document_checklists")
    .update({
      is_satisfied: isSatisfied,
      verified_by: isSatisfied ? auth.user.id : null,
      verified_at: isSatisfied ? new Date().toISOString() : null,
      ...(options?.notes !== undefined ? { notes: options.notes } : {}),
      ...(options?.attachmentBucket !== undefined ? { attachment_bucket: options.attachmentBucket } : {}),
      ...(options?.attachmentPath !== undefined ? { attachment_path: options.attachmentPath } : {}),
    })
    .eq("id", checklistId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };
  revalidatePath("/legislativo");
  return { success: true };
}

export async function toggleLegislativePortalVisibility(
  organizationId: string,
  itemId: string,
  isPublic: boolean,
  isFeatured?: boolean
) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const updatePayload: Record<string, unknown> = {
    is_public: isPublic,
    updated_at: new Date().toISOString(),
  };
  if (typeof isFeatured === "boolean") {
    updatePayload.is_featured = isFeatured;
  }

  const { data, error } = await supabase
    .from("legislative_items")
    .update(updatePayload)
    .eq("id", itemId)
    .eq("organization_id", organizationId)
    .select("*")
    .single();

  if (error) return { success: false, error: error.message };
  revalidatePath("/legislativo");
  revalidatePath("/portal");
  revalidatePath("/portal/legislativo");
  return { success: true, data };
}

export async function listDocumentVersionsAction(organizationId: string, itemId: string) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error, versions: [], history: [] };

  const admin = getAdminSupabase() ?? supabase;
  const [verRes, histRes] = await Promise.all([
    admin
      .from("document_versions")
      .select("id, version_number, content, created_by, created_at")
      .eq("organization_id", organizationId)
      .eq("document_id", itemId)
      .order("version_number", { ascending: false })
      .limit(30),
    admin
      .from("legislative_history_events")
      .select("*")
      .eq("entity_type", "legislative_item")
      .eq("entity_id", itemId)
      .order("created_at", { ascending: false })
      .limit(40),
  ]);

  return {
    success: true,
    versions: verRes.data ?? [],
    history: histRes.data ?? [],
  };
}

export async function deleteLegislativeItem(organizationId: string, itemId: string, reason?: string) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const admin = getAdminSupabase() ?? supabase;
  const { data: existing } = await admin
    .from("legislative_items")
    .select("id, number, year, title, status, chamber_organization_id")
    .eq("id", itemId)
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!existing) return { success: false, error: "Propositura não encontrada." };

  const nowIso = new Date().toISOString();
  const deleteReason = reason?.trim() || "Arquivada / removida para lixeira legislativa.";
  const { error } = await admin
    .from("legislative_items")
    .update({
      deleted_at: nowIso,
      deleted_by: auth.user.id,
      delete_reason: deleteReason,
      updated_by: auth.user.id,
      is_public: false,
    })
    .eq("id", itemId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };

  const chamberId = existing.chamber_organization_id || (await resolveChamberOrgId(admin, organizationId));
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: String(chamberId),
    organizationId,
    entityType: "legislative_item",
    entityId: itemId,
    entityLabel: `${existing.number}/${existing.year} — ${existing.title}`,
    action: "soft_deleted",
    summary: `Propositura movida para o Arquivo/Lixeira: ${existing.number}/${existing.year}`,
    reason: deleteReason,
    beforeSnapshot: { status: existing.status },
    afterSnapshot: { deleted_at: nowIso },
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo");
  revalidatePath("/legislativo/historico");
  revalidatePath("/portal");
  revalidatePath("/portal/legislativo");
  return { success: true };
}

/**
 * Atualiza papel/acesso ou remove/convida membro da equipe no painel do cliente.
 */
const ALL_TEAM_ROLES = [
  "parliamentarian",
  "chief_of_staff",
  "staff",
  "advisor",
  "intern",
  "president",
  "admin",
  "councilor",
  "councilor_advisor",
  "mesa_secretary",
  "session_operator",
  "legislative_clerk",
  "legal_counsel",
] as const;

export type TeamMemberRoleValue = (typeof ALL_TEAM_ROLES)[number];

const TeamRoleSchema = z.enum(ALL_TEAM_ROLES);

const InviteMemberSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome completo.").max(120),
  email: z.string().trim().email("Informe um e-mail válido."),
  roleTitle: z.string().trim().max(120).optional(),
  role: TeamRoleSchema.default("advisor"),
  password: z.string().max(128).optional().or(z.literal("")),
});

export async function inviteTeamMemberAction(
  organizationId: string,
  input: {
    name: string;
    email: string;
    roleTitle?: string;
    role: TeamMemberRoleValue | string;
    password?: string;
  }
) {
  const parsed = InviteMemberSchema.safeParse(input);
  if (!parsed.success) {
    const firstMsg = parsed.error.issues[0]?.message || "Dados do convite inválidos.";
    return { success: false, error: firstMsg };
  }

  const cleanPassword = parsed.data.password?.trim() || "";
  if (cleanPassword.length > 0) {
    const pwCheck = await assertPasswordSecurity(cleanPassword);
    if (!pwCheck.ok) {
      return { success: false, error: pwCheck.error || "Senha inválida ou insegura." };
    }
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { strictLeadership: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const modCheck = await requireModuleEnabled(organizationId, "team");
  if (!modCheck.ok) {
    return { success: false, error: modCheck.error };
  }
  const quotaCheck = await checkPlanQuota(organizationId, "members");
  if (!quotaCheck.ok) {
    return { success: false, error: quotaCheck.error };
  }

  const adminDb = getAdminSupabase();
  if (!adminDb) {
    return {
      success: false,
      error: "Gerenciamento de convites indisponível (SUPABASE_SERVICE_ROLE_KEY ausente).",
    };
  }

  const emailNormalized = parsed.data.email.toLowerCase();
  const roleTitle = parsed.data.roleTitle || "Assessor Parlamentar";

  let targetUserId: string | null = null;
  let inviteEmailSent = false;

  const { data: existingUserId } = await adminDb.rpc("find_auth_user_id_by_email", {
    p_email: emailNormalized,
  });

  if (typeof existingUserId === "string" && UUID_REGEX.test(existingUserId)) {
    targetUserId = existingUserId;
    if (cleanPassword.length > 0) {
      await adminDb.auth.admin.updateUserById(existingUserId, {
        password: cleanPassword,
        email_confirm: true,
      });
    }
  } else if (cleanPassword.length > 0) {
    const created = await adminDb.auth.admin.createUser({
      email: emailNormalized,
      password: cleanPassword,
      email_confirm: true,
      user_metadata: {
        display_name: parsed.data.name,
        institutional_role: roleTitle,
      },
    });
    if (created.error || !created.data?.user?.id) {
      return {
        success: false,
        error: created.error?.message || "Não foi possível criar acesso direto para este e-mail.",
      };
    }
    targetUserId = created.data.user.id;
  } else {
    const inviteRes = await adminDb.auth.admin.inviteUserByEmail(emailNormalized, {
      data: {
        display_name: parsed.data.name,
        institutional_role: roleTitle,
      },
    });
    if (!inviteRes.error && inviteRes.data?.user?.id) {
      targetUserId = inviteRes.data.user.id;
      inviteEmailSent = true;
    } else {
      return {
        success: false,
        error: inviteRes.error?.message || "Não foi possível enviar convite para este e-mail.",
      };
    }
  }

  const nowIso = new Date().toISOString();
  await adminDb.from("profiles").upsert({
    user_id: targetUserId,
    display_name: parsed.data.name,
    institutional_role: roleTitle,
    updated_at: nowIso,
  });

  const { data: existingMem } = await adminDb
    .from("memberships")
    .select("id, status")
    .eq("organization_id", organizationId)
    .eq("user_id", targetUserId)
    .maybeSingle();

  if (existingMem?.status === "active") {
    return {
      success: false,
      error: "Este usuário já possui vínculo ativo nesta equipe.",
    };
  }

  const nextStatus = inviteEmailSent ? "invited" : "active";
  const mutation = existingMem?.id
    ? await adminDb
        .from("memberships")
        .update({
          role: parsed.data.role,
          status: nextStatus,
          joined_at: nextStatus === "active" ? nowIso : null,
        })
        .eq("id", existingMem.id)
        .eq("organization_id", organizationId)
        .select("*")
        .single()
    : await adminDb
        .from("memberships")
        .insert({
          organization_id: organizationId,
          user_id: targetUserId,
          role: parsed.data.role,
          status: nextStatus,
          joined_at: nextStatus === "active" ? nowIso : null,
        })
        .select("*")
        .single();

  if (mutation.error || !mutation.data) {
    return {
      success: false,
      error: mutation.error?.message || "Falha ao registrar vínculo do membro.",
    };
  }

  // Se o membro convidado na Câmara for Vereador/Presidente, garante vínculo nominal na legislatura ativa
  if (
    parsed.data.role === "councilor" ||
    parsed.data.role === "president" ||
    parsed.data.role === "parliamentarian"
  ) {
    const { data: orgInfo } = await adminDb
      .from("organizations")
      .select("id, kind")
      .eq("id", organizationId)
      .maybeSingle();

    if (orgInfo?.kind === "chamber") {
      const { data: leg } = await adminDb
        .from("chamber_legislatures")
        .select("id, starts_on")
        .eq("chamber_organization_id", organizationId)
        .eq("status", "active")
        .is("deleted_at", null)
        .order("starts_on", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (leg?.id) {
        const { data: existingCouncilor } = await adminDb
          .from("chamber_councilors")
          .select("id")
          .eq("legislature_id", leg.id)
          .eq("user_id", targetUserId)
          .is("deleted_at", null)
          .maybeSingle();

        if (!existingCouncilor?.id) {
          await adminDb.from("chamber_councilors").insert({
            chamber_organization_id: organizationId,
            legislature_id: leg.id,
            user_id: targetUserId,
            full_name: parsed.data.name,
            parliamentary_name: parsed.data.name,
            institutional_email: emailNormalized,
            mandate_status: "titular",
            is_voting_active: nextStatus === "active",
            joined_on: leg.starts_on || "2025-01-01",
          });
        }
      }
    }
  }

  revalidatePath("/equipe");
  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/plenario");
  revalidatePath("/tarefas");
  return {
    success: true,
    data: mutation.data,
    status: nextStatus,
  };
}

export async function updateTeamMemberRole(
  organizationId: string,
  membershipId: string,
  role: TeamMemberRoleValue | string
) {
  if (!membershipId || !UUID_REGEX.test(membershipId)) {
    return { success: false, error: "ID de membro inválido." };
  }
  const parsedRole = TeamRoleSchema.safeParse(role);
  if (!parsedRole.success) {
    return { success: false, error: "Papel RBAC inválido." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { strictLeadership: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  if (membershipId === auth.membershipId && !isLeadershipRole(parsedRole.data, auth.isActivePresident)) {
    return {
      success: false,
      error: "Você não pode rebaixar o próprio perfil administrativo.",
    };
  }

  const adminDb = getAdminSupabase();
  if (!adminDb) {
    return {
      success: false,
      error: "Edição de papéis indisponível (SUPABASE_SERVICE_ROLE_KEY ausente).",
    };
  }

  const { data: prevMem } = await adminDb
    .from("memberships")
    .select("id, role, user_id")
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  const { data, error } = await adminDb
    .from("memberships")
    .update({ role: parsedRole.data })
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { success: false, error: error?.message || "Membro não encontrado neste gabinete." };
  }

  if (prevMem?.user_id && prevMem.role === "councilor" && parsedRole.data !== "councilor") {
    await adminDb
      .from("chamber_councilors")
      .update({ is_voting_active: false, updated_at: new Date().toISOString() })
      .eq("chamber_organization_id", organizationId)
      .eq("user_id", prevMem.user_id)
      .is("deleted_at", null);
  }

  revalidatePath("/equipe");
  revalidatePath("/legislativo/vereadores");
  return { success: true };
}

export async function removeTeamMember(organizationId: string, membershipId: string) {
  if (!membershipId || !UUID_REGEX.test(membershipId)) {
    return { success: false, error: "ID de membro inválido." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { strictLeadership: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  if (membershipId === auth.membershipId) {
    return { success: false, error: "Você não pode remover o próprio acesso ao gabinete." };
  }

  const adminDb = getAdminSupabase();
  if (!adminDb) {
    return {
      success: false,
      error: "Remoção de membros indisponível (SUPABASE_SERVICE_ROLE_KEY ausente).",
    };
  }

  const { data: targetMem } = await adminDb
    .from("memberships")
    .select("id, role, user_id")
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!targetMem) {
    return { success: false, error: "Membro não encontrado neste gabinete." };
  }

  const protectedRoles = new Set(["owner", "parliamentarian", "president", "admin"]);
  if (protectedRoles.has(targetMem.role) && auth.role !== "owner" && !auth.isActivePresident) {
    return {
      success: false,
      error: "Somente o proprietário (owner) ou a Presidência ativa pode revogar este papel institucional.",
    };
  }
  if (targetMem.role === "owner") {
    return {
      success: false,
      error: "O proprietário principal da organização não pode ser revogado pela listagem de equipe.",
    };
  }

  const { data, error } = await adminDb
    .from("memberships")
    .update({ status: "revoked" })
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { success: false, error: error?.message || "Membro não encontrado neste gabinete." };
  }

  if (targetMem.user_id && targetMem.role === "councilor") {
    await adminDb
      .from("chamber_councilors")
      .update({ is_voting_active: false, updated_at: new Date().toISOString() })
      .eq("chamber_organization_id", organizationId)
      .eq("user_id", targetMem.user_id)
      .is("deleted_at", null);
  }

  revalidatePath("/equipe");
  revalidatePath("/legislativo/vereadores");
  return { success: true };
}

/**
 * CRUD de Agenda (`public.agenda_events`) com visibilidade pública/interna.
 */
export async function createAgendaEventAction(
  organizationId: string,
  event: {
    title: string;
    description?: string;
    event_type: "meeting" | "session" | "hearing" | "visit" | "event" | "other";
    visibility: "public" | "internal" | "confidential";
    starts_at: string;
    ends_at: string;
    location: string;
  }
) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const user = auth.user;

  const workspaceId = await resolveDefaultWorkspaceId(supabase, organizationId);
  if (!workspaceId) {
    return { success: false, error: "Nenhum workspace ativo encontrado para a organização." };
  }

  const { data, error } = await supabase
    .from("agenda_events")
    .insert({
      organization_id: organizationId,
      workspace_id: workspaceId,
      title: event.title.trim(),
      description: event.description?.trim() || null,
      event_type: event.event_type,
      visibility: event.visibility,
      status: "scheduled",
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      location: event.location.trim(),
      created_by: user.id,
    })
    .select("*")
    .single();

  if (error) return { success: false, error: error.message };
  revalidatePath("/agenda");
  revalidatePath("/");
  revalidatePath("/portal");
  return { success: true, data };
}

export async function deleteAgendaEvent(organizationId: string, eventId: string) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const { error } = await supabase
    .from("agenda_events")
    .delete()
    .eq("id", eventId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };
  revalidatePath("/agenda");
  revalidatePath("/portal");
  return { success: true };
}

const TaskStatusSchema = z.enum(["todo", "in_progress", "review", "done"]);
const InspectionStatusSchema = z.enum([
  "draft",
  "planned",
  "in_progress",
  "report_pending",
  "referred",
  "concluded",
  "archived",
]);
const ParticipationCategorySchema = z.enum([
  "health",
  "education",
  "infrastructure",
  "security",
  "transport",
  "culture",
  "environment",
  "social",
  "other",
]);
const ParticipationStatusSchema = z.enum([
  "submitted",
  "in_analysis",
  "accepted",
  "converted_to_proposal",
  "rejected",
  "archived",
]);

function normalizeTaskPriority(priority?: string): "low" | "medium" | "high" | "urgent" {
  if (priority === "low" || priority === "medium" || priority === "high" || priority === "urgent") {
    return priority;
  }
  return "medium";
}

/**
 * CRUD de Tarefas (tasks & task_assignments)
 */
export async function createTaskAction(
  organizationId: string,
  input: {
    title: string;
    description?: string;
    priority?: "low" | "normal" | "medium" | "high" | "urgent";
    due_at?: string | null;
    assigneeMembershipId?: string | null;
    demandId?: string | null;
  }
) {
  if (!input?.title || input.title.trim().length < 3) {
    return { success: false, error: "Título da tarefa deve ter ao menos 3 caracteres." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const workspaceId = await resolveDefaultWorkspaceId(supabase, organizationId);
  if (!workspaceId) {
    return { success: false, error: "Nenhum workspace ativo encontrado para a organização." };
  }

  const { data: task, error } = await supabase
    .from("tasks")
    .insert({
      organization_id: organizationId,
      workspace_id: workspaceId,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      status: "todo",
      priority: normalizeTaskPriority(input.priority),
      due_at: input.due_at || null,
      demand_id: input.demandId && UUID_REGEX.test(input.demandId) ? input.demandId : null,
      created_by: auth.user.id,
    })
    .select("*")
    .single();

  if (error || !task) {
    return { success: false, error: error?.message || "Erro ao criar tarefa." };
  }

  if (input.assigneeMembershipId && UUID_REGEX.test(input.assigneeMembershipId)) {
    const { data: targetMember } = await supabase
      .from("memberships")
      .select("id")
      .eq("id", input.assigneeMembershipId)
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .maybeSingle();

    if (targetMember?.id) {
      await supabase.from("task_assignments").insert({
        organization_id: organizationId,
        task_id: task.id,
        membership_id: targetMember.id,
      });
    }
  }

  revalidatePath("/tarefas");
  revalidatePath("/");
  return { success: true, data: task };
}

export async function toggleTaskStatus(organizationId: string, taskId: string, status: string) {
  if (!taskId || !UUID_REGEX.test(taskId)) {
    return { success: false, error: "ID de tarefa inválido." };
  }
  const parsedStatus = TaskStatusSchema.safeParse(status);
  if (!parsedStatus.success) {
    return { success: false, error: "Status de tarefa inválido." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const { data, error } = await supabase
    .from("tasks")
    .update({ status: parsedStatus.data, updated_at: new Date().toISOString() })
    .eq("id", taskId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Tarefa não encontrada." };
  revalidatePath("/tarefas");
  revalidatePath("/");
  return { success: true, data };
}

export async function deleteTask(organizationId: string, taskId: string) {
  if (!taskId || !UUID_REGEX.test(taskId)) {
    return { success: false, error: "ID de tarefa inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const { error } = await supabase
    .from("tasks")
    .delete()
    .eq("id", taskId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };
  revalidatePath("/tarefas");
  revalidatePath("/");
  return { success: true };
}

/**
 * CRUD de Cidadãos (citizens)
 */
export async function createCitizenAction(
  organizationId: string,
  input: {
    name: string;
    phone: string;
    email?: string | null;
    neighborhood: string;
    preferred_channel: "email" | "phone" | "in_person" | "portal";
    tags?: string[];
    notes?: string | null;
    city?: string | null;
    state?: string | null;
  }
) {
  const validation = validateForm(citizenSchema, input);
  if (!validation.success) {
    const firstMsg = Object.values(validation.errors)[0] || "Dados inválidos.";
    return { success: false, error: firstMsg, errors: validation.errors };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const modCheck = await requireModuleEnabled(organizationId, "crm");
  if (!modCheck.ok) {
    return { success: false, error: modCheck.error };
  }

  const quotaCheck = await checkPlanQuota(organizationId, "citizens");
  if (!quotaCheck.ok) {
    return { success: false, error: quotaCheck.error };
  }

  const data = validation.data;
  const { data: created, error } = await supabase
    .from("citizens")
    .insert({
      organization_id: organizationId,
      name: data.name,
      phone: data.phone,
      email: data.email || null,
      neighborhood: data.neighborhood,
      city: data.city || null,
      state: data.state || null,
      preferred_channel: data.preferred_channel,
      tags: data.tags && data.tags.length > 0 ? data.tags : [],
      notes: data.notes || null,
      status: "active",
      created_by: auth.user.id,
    })
    .select("*")
    .single();

  if (error || !created) {
    return { success: false, error: error?.message || "Erro ao cadastrar cidadão." };
  }

  revalidatePath("/cidadaos");
  return { success: true, data: created };
}

export async function deleteCitizen(organizationId: string, citizenId: string) {
  if (!citizenId || !UUID_REGEX.test(citizenId)) {
    return { success: false, error: "ID de cidadão inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const { error } = await supabase
    .from("citizens")
    .delete()
    .eq("id", citizenId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };
  revalidatePath("/cidadaos");
  return { success: true };
}

/**
 * CRUD de Fiscalização Parlamentar (`public.inspection_cases`)
 */
export async function createInspectionCaseAction(
  organizationId: string,
  input: {
    title: string;
    scope?: string;
    target_entity: string;
    location_text?: string;
    priority?: "low" | "normal" | "high" | "urgent";
    findings?: string;
    action_taken?: string;
  }
) {
  if (!input.title || input.title.trim().length < 5) {
    return { success: false, error: "Título da fiscalização deve ter ao menos 5 caracteres." };
  }
  if (!input.target_entity || input.target_entity.trim().length < 2) {
    return { success: false, error: "Informe o órgão ou entidade alvo da fiscalização." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const workspaceId = await resolveDefaultWorkspaceId(supabase, organizationId);
  if (!workspaceId) {
    return { success: false, error: "Nenhum workspace ativo encontrado para a organização." };
  }

  const caseNumber = `FISC-${new Date().getFullYear()}-${String(randomInt(100, 9999)).padStart(4, "0")}`;
  const priority =
    input.priority === "low" ||
    input.priority === "normal" ||
    input.priority === "high" ||
    input.priority === "urgent"
      ? input.priority
      : "normal";

  const { data: created, error } = await supabase
    .from("inspection_cases")
    .insert({
      organization_id: organizationId,
      workspace_id: workspaceId,
      case_number: caseNumber,
      title: input.title.trim(),
      scope: input.scope?.trim() || "Fiscalização in loco / diligência parlamentar",
      target_entity: input.target_entity.trim(),
      location_text: input.location_text?.trim() || null,
      status: "in_progress",
      priority,
      findings: input.findings?.trim() || null,
      action_taken:
        input.action_taken?.trim() ||
        "Vistoria inicial registrada pela assessoria técnica do gabinete.",
      created_by: auth.user.id,
    })
    .select("*")
    .single();

  if (error || !created) {
    return { success: false, error: error?.message || "Erro ao registrar caso de fiscalização." };
  }

  revalidatePath("/fiscalizacao");
  return { success: true, data: created };
}

export async function updateInspectionStatusAction(
  organizationId: string,
  caseId: string,
  status: string,
  actionTaken?: string
) {
  if (!caseId || !UUID_REGEX.test(caseId)) {
    return { success: false, error: "ID do caso inválido." };
  }
  const parsed = InspectionStatusSchema.safeParse(status);
  if (!parsed.success) {
    return { success: false, error: "Status de fiscalização inválido." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("inspection_cases")
    .update({
      status: parsed.data,
      ...(actionTaken !== undefined ? { action_taken: actionTaken.trim() } : {}),
      ...(parsed.data === "concluded" || parsed.data === "archived" ? { closed_at: nowIso } : {}),
      updated_at: nowIso,
    })
    .eq("id", caseId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Caso não encontrado." };
  revalidatePath("/fiscalizacao");
  return { success: true, data };
}

/**
 * CRUD de Participação Popular (`public.popular_participation`)
 */
export async function createParticipationProposalAction(
  organizationId: string,
  input: {
    title: string;
    description: string;
    category?: string;
    authorName?: string;
    neighborhood?: string;
  }
) {
  if (!input.title || input.title.trim().length < 5) {
    return { success: false, error: "Título da sugestão deve ter ao menos 5 caracteres." };
  }
  if (!input.description || input.description.trim().length < 10) {
    return { success: false, error: "Descrição deve ter ao menos 10 caracteres." };
  }

  const parsedCategory = ParticipationCategorySchema.safeParse(input.category || "other");
  const category = parsedCategory.success ? parsedCategory.data : "other";

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const workspaceId = await resolveDefaultWorkspaceId(supabase, organizationId);
  if (!workspaceId) {
    return { success: false, error: "Nenhum workspace ativo encontrado para a organização." };
  }

  const authorMetaParts: string[] = [];
  if (input.authorName?.trim()) authorMetaParts.push(`Autor: ${input.authorName.trim()}`);
  if (input.neighborhood?.trim()) authorMetaParts.push(`Região: ${input.neighborhood.trim()}`);
  const fullDescription =
    authorMetaParts.length > 0
      ? `[${authorMetaParts.join(" · ")}]\n${input.description.trim()}`
      : input.description.trim();

  const { data: created, error } = await supabase
    .from("popular_participation")
    .insert({
      organization_id: organizationId,
      workspace_id: workspaceId,
      title: input.title.trim(),
      description: fullDescription,
      category,
      status: "submitted",
      votes_count: 1,
    })
    .select("*")
    .single();

  if (error || !created) {
    return { success: false, error: error?.message || "Erro ao registrar sugestão comunitária." };
  }

  revalidatePath("/participacao");
  return { success: true, data: created };
}

export async function supportParticipationProposalAction(
  organizationId: string,
  proposalId: string
) {
  if (!proposalId || !UUID_REGEX.test(proposalId)) {
    return { success: false, error: "ID de sugestão inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const modCheck = await requireModuleEnabled(organizationId, "participation");
  if (!modCheck.ok) {
    return { success: false, error: modCheck.error };
  }

  const { data: rpcRes, error: rpcErr } = await supabase.rpc("cast_participation_vote", {
    p_org_id: organizationId,
    p_proposal_id: proposalId,
  });

  if (rpcErr || !rpcRes?.ok) {
    return {
      success: false,
      alreadyVoted: Boolean(rpcRes?.already_voted),
      error: rpcRes?.error || rpcErr?.message || "Não foi possível registrar o apoio.",
    };
  }

  const { data: updated } = await supabase
    .from("popular_participation")
    .select("*")
    .eq("id", proposalId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  revalidatePath("/participacao");
  return { success: true, data: updated };
}

export async function convertParticipationToLegislativeAction(
  organizationId: string,
  proposalId: string,
  targetType: DbLegislativeType = "indication"
) {
  if (!proposalId || !UUID_REGEX.test(proposalId)) {
    return { success: false, error: "ID de sugestão inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const { data: proposal } = await supabase
    .from("popular_participation")
    .select("id, workspace_id, title, description, converted_legislative_id")
    .eq("id", proposalId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!proposal) {
    return { success: false, error: "Sugestão não localizada." };
  }

  if (proposal.converted_legislative_id) {
    return { success: false, error: "Sugestão já convertida em propositura legislativa." };
  }

  const year = new Date().getFullYear();
  const prefix = getDocumentMatrixSpec(targetType).shortTag || "POP";
  const code = `${prefix}-${String(randomInt(100, 9999)).padStart(4, "0")}/${year}`;

  const { data: legItem, error: legErr } = await supabase
    .from("legislative_items")
    .insert({
      organization_id: organizationId,
      workspace_id: proposal.workspace_id,
      type: targetType,
      number: code,
      year,
      title: proposal.title,
      summary: proposal.description,
      content: proposal.description,
      status: "draft",
      is_public: false,
      created_by: auth.user.id,
    })
    .select("id, number")
    .single();

  if (legErr || !legItem) {
    return { success: false, error: legErr?.message || "Falha ao gerar minuta legislativa." };
  }

  const { data: updated, error: updErr } = await supabase
    .from("popular_participation")
    .update({
      status: "converted_to_proposal",
      converted_legislative_id: legItem.id,
    })
    .eq("id", proposalId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (updErr) {
    return { success: false, error: updErr.message };
  }

  revalidatePath("/participacao");
  revalidatePath("/legislativo");
  return { success: true, data: updated, legislativeItem: legItem };
}

export async function updateParticipationStatusAction(
  organizationId: string,
  proposalId: string,
  status: string
) {
  if (!proposalId || !UUID_REGEX.test(proposalId)) {
    return { success: false, error: "ID de sugestão inválido." };
  }
  const parsed = ParticipationStatusSchema.safeParse(status);
  if (!parsed.success) {
    return { success: false, error: "Status inválido." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const { data, error } = await supabase
    .from("popular_participation")
    .update({ status: parsed.data })
    .eq("id", proposalId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Sugestão não encontrada." };
  revalidatePath("/participacao");
  return { success: true, data };
}

/**
 * Diretório de Destinatários Oficiais (`public.smart_recipients` — Migration 007)
 */
const SmartRecipientSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do destinatário.").max(140),
  roleTitle: z.string().trim().min(2, "Informe o cargo ou função.").max(140),
  institution: z.string().trim().min(2, "Informe o órgão ou instituição.").max(160),
  unit: z.string().trim().max(120).optional().nullable(),
  email: z.string().trim().email("E-mail inválido.").optional().or(z.literal("")),
  protocolChannel: z.string().trim().min(2).max(80).default("protocolo_eletronico"),
  acceptedSignatureLevel: z
    .enum(["none", "simple", "advanced_native", "qualified_icp_brasil", "govbr_advanced"])
    .default("advanced_native"),
  officialSourceUrl: z.string().trim().max(400).optional().or(z.literal("")),
});

export async function createSmartRecipientAction(
  organizationId: string,
  input: z.input<typeof SmartRecipientSchema>
) {
  const parsed = SmartRecipientSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Dados do destinatário inválidos.",
    };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const modCheck = await requireModuleEnabled(organizationId, "legislative");
  if (!modCheck.ok) {
    return { success: false, error: modCheck.error };
  }

  const rawUrl = parsed.data.officialSourceUrl?.trim() || "";
  const safeSourceUrl = rawUrl ? safeHttpUrl(rawUrl) : null;
  if (rawUrl && !safeSourceUrl) {
    return {
      success: false,
      error: "URL oficial inválida. Informe um endereço http:// ou https:// válido.",
    };
  }

  const { data, error } = await supabase
    .from("smart_recipients")
    .insert({
      organization_id: organizationId,
      name: parsed.data.name,
      role_title: parsed.data.roleTitle,
      institution: parsed.data.institution,
      unit: parsed.data.unit || null,
      email: parsed.data.email || null,
      protocol_channel: parsed.data.protocolChannel,
      accepted_signature_level: parsed.data.acceptedSignatureLevel,
      official_source_url: safeSourceUrl,
      updated_by: auth.user.id,
    })
    .select("*")
    .single();

  if (error || !data) {
    return { success: false, error: error?.message || "Erro ao salvar destinatário oficial." };
  }

  const admin = getAdminSupabase() ?? supabase;
  const chamberId = await resolveChamberOrgId(admin, organizationId);
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "recipient",
    entityId: String(data.id),
    entityLabel: `${data.name} — ${data.institution}`,
    action: "created",
    summary: `Destinatário cadastrado: ${data.name} (${data.institution})`,
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/destinatarios");
  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/historico");
  return { success: true, data };
}

export async function deleteSmartRecipientAction(organizationId: string, recipientId: string, reason?: string) {
  if (!recipientId || !UUID_REGEX.test(recipientId)) {
    return { success: false, error: "ID de destinatário inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const admin = getAdminSupabase() ?? supabase;
  const { data: existing } = await admin
    .from("smart_recipients")
    .select("id, name, institution")
    .eq("id", recipientId)
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!existing) return { success: false, error: "Destinatário não encontrado." };

  const deleteReason = reason?.trim() || "Destinatário arquivado preservando protocolos vinculados.";
  const { error } = await admin
    .from("smart_recipients")
    .update({
      is_active: false,
      deleted_at: new Date().toISOString(),
      deleted_by: auth.user.id,
      delete_reason: deleteReason,
      updated_by: auth.user.id,
    })
    .eq("id", recipientId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };

  const chamberId = await resolveChamberOrgId(admin, organizationId);
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "recipient",
    entityId: recipientId,
    entityLabel: `${existing.name} — ${existing.institution}`,
    action: "soft_deleted",
    summary: `Destinatário arquivado/excluído: ${existing.name}`,
    reason: deleteReason,
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/destinatarios");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

/**
 * Protocolos e Controle de Prazos (`public.document_protocols` — Migration 007)
 */
const ProtocolStatusSchema = z.enum([
  "pending",
  "submitted",
  "confirmed",
  "returned",
  "archived",
]);

const CreateProtocolSchema = z.object({
  documentId: z.string().uuid("Selecione a propositura vinculada."),
  recipientId: z.string().uuid().optional().nullable().or(z.literal("")),
  protocolNumber: z.string().trim().min(1, "Informe o número do protocolo.").max(80),
  channel: z.string().trim().min(2, "Informe o canal de envio.").max(100),
  status: ProtocolStatusSchema.default("submitted"),
  deadlineType: z
    .enum(["legal", "regimental", "administrative", "internal", "estimated"])
    .default("regimental"),
  deadlineAt: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export async function createDocumentProtocolAction(
  organizationId: string,
  input: z.input<typeof CreateProtocolSchema>
) {
  const parsed = CreateProtocolSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Dados do protocolo inválidos.",
    };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const modCheck = await requireModuleEnabled(organizationId, "legislative");
  if (!modCheck.ok) {
    return { success: false, error: modCheck.error };
  }

  const { data: docExists } = await supabase
    .from("legislative_items")
    .select("id")
    .eq("id", parsed.data.documentId)
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!docExists) {
    return { success: false, error: "Propositura não encontrada neste gabinete." };
  }

  if (parsed.data.recipientId) {
    const { data: recExists } = await supabase
      .from("smart_recipients")
      .select("id")
      .eq("id", parsed.data.recipientId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!recExists) {
      return { success: false, error: "Destinatário inválido para esta organização." };
    }
  }

  const nowIso = new Date().toISOString();
  const deadlineIso = parsed.data.deadlineAt
    ? new Date(`${parsed.data.deadlineAt}T18:00:00`).toISOString()
    : null;

  const { data, error } = await supabase
    .from("document_protocols")
    .insert({
      organization_id: organizationId,
      document_id: parsed.data.documentId,
      recipient_id: parsed.data.recipientId || null,
      protocol_number: parsed.data.protocolNumber,
      channel: parsed.data.channel,
      status: parsed.data.status,
      submitted_at: parsed.data.status !== "pending" ? nowIso : null,
      confirmed_at: parsed.data.status === "confirmed" ? nowIso : null,
      deadline_type: parsed.data.deadlineType,
      deadline_at: deadlineIso,
      notes: parsed.data.notes || null,
      updated_by: auth.user.id,
    })
    .select("*")
    .single();

  if (error || !data) {
    return { success: false, error: error?.message || "Erro ao registrar protocolo." };
  }

  const admin = getAdminSupabase() ?? supabase;
  const chamberId = await resolveChamberOrgId(admin, organizationId);
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "protocol",
    entityId: String(data.id),
    entityLabel: data.protocol_number || data.channel,
    action: "created",
    summary: `Protocolo registrado: ${data.protocol_number || data.channel}`,
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo");
  revalidatePath("/legislativo/historico");
  return { success: true, data };
}

export async function updateDocumentProtocolStatusAction(
  organizationId: string,
  protocolId: string,
  status: string,
  notes?: string | null
) {
  if (!protocolId || !UUID_REGEX.test(protocolId)) {
    return { success: false, error: "ID de protocolo inválido." };
  }
  const parsed = ProtocolStatusSchema.safeParse(status);
  if (!parsed.success) {
    return { success: false, error: "Status de protocolo inválido." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("document_protocols")
    .update({
      status: parsed.data,
      ...(parsed.data === "submitted" ? { submitted_at: nowIso } : {}),
      ...(parsed.data === "confirmed" ? { confirmed_at: nowIso } : {}),
      ...(notes !== undefined ? { notes: notes?.trim() || null } : {}),
      updated_by: auth.user.id,
    })
    .eq("id", protocolId)
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .select("*")
    .maybeSingle();

  if (error || !data) {
    return { success: false, error: error?.message || "Protocolo não encontrado." };
  }

  const admin = getAdminSupabase() ?? supabase;
  const chamberId = await resolveChamberOrgId(admin, organizationId);
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "protocol",
    entityId: protocolId,
    entityLabel: data.protocol_number || data.channel,
    action: "status_changed",
    summary: `Status do protocolo alterado para "${parsed.data}".`,
    reason: notes?.trim() || null,
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo/historico");
  return { success: true, data };
}

export async function updateCitizenAction(
  organizationId: string,
  citizenId: string,
  input: {
    name: string;
    phone: string;
    email?: string | null;
    neighborhood: string;
    preferred_channel: "email" | "phone" | "in_person" | "portal";
    tags?: string[];
    notes?: string | null;
    city?: string | null;
    state?: string | null;
  }
) {
  if (!citizenId || !UUID_REGEX.test(citizenId)) {
    return { success: false, error: "ID de munícipe inválido." };
  }
  const validation = validateForm(citizenSchema, input);
  if (!validation.success) {
    const firstMsg = Object.values(validation.errors)[0] || "Dados inválidos.";
    return { success: false, error: firstMsg };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const d = validation.data;
  const { data, error } = await supabase
    .from("citizens")
    .update({
      name: d.name,
      phone: d.phone,
      email: d.email || null,
      neighborhood: d.neighborhood,
      city: d.city || null,
      state: d.state || null,
      preferred_channel: d.preferred_channel,
      tags: d.tags && d.tags.length > 0 ? d.tags : [],
      notes: d.notes || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", citizenId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Munícipe não encontrado." };
  revalidatePath("/cidadaos");
  return { success: true, data };
}

export async function updateAgendaEventAction(
  organizationId: string,
  eventId: string,
  event: {
    title: string;
    description?: string;
    event_type: "session" | "hearing" | "meeting" | "visit" | "event" | "deadline";
    visibility: "internal" | "public" | "confidential";
    starts_at: string;
    ends_at: string;
    location: string;
    status?: "scheduled" | "completed" | "cancelled";
  }
) {
  if (!eventId || !UUID_REGEX.test(eventId)) {
    return { success: false, error: "ID de evento inválido." };
  }
  if (!event.title || event.title.trim().length < 3) {
    return { success: false, error: "Informe o título do compromisso." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const { data, error } = await supabase
    .from("agenda_events")
    .update({
      title: event.title.trim(),
      description: event.description?.trim() || null,
      event_type: event.event_type,
      visibility: event.visibility,
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      location: event.location.trim(),
      ...(event.status ? { status: event.status } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", eventId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Compromisso não encontrado." };
  revalidatePath("/agenda");
  revalidatePath("/portal");
  return { success: true, data };
}

export async function updateTaskAction(
  organizationId: string,
  taskId: string,
  input: {
    title: string;
    description?: string | null;
    priority?: "low" | "normal" | "medium" | "high" | "urgent";
    status?: string;
    due_at?: string | null;
    demand_id?: string | null;
    assigned_membership_id?: string | null;
  }
) {
  if (!taskId || !UUID_REGEX.test(taskId)) {
    return { success: false, error: "ID de tarefa inválido." };
  }
  if (!input.title || input.title.trim().length < 3) {
    return { success: false, error: "Título deve ter pelo menos 3 caracteres." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const dueIso = input.due_at ? new Date(`${input.due_at}T18:00:00`).toISOString() : null;
  const { data, error } = await supabase
    .from("tasks")
    .update({
      title: input.title.trim(),
      description: input.description?.trim() || null,
      priority: normalizeTaskPriority(input.priority),
      ...(input.status && TaskStatusSchema.safeParse(input.status).success ? { status: input.status } : {}),
      due_at: dueIso,
      demand_id: input.demand_id && UUID_REGEX.test(input.demand_id) ? input.demand_id : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", taskId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Tarefa não encontrada." };

  if (input.assigned_membership_id !== undefined) {
    await supabase.from("task_assignments").delete().eq("task_id", taskId);
    if (input.assigned_membership_id && UUID_REGEX.test(input.assigned_membership_id)) {
      await supabase.from("task_assignments").insert({
        organization_id: organizationId,
        task_id: taskId,
        membership_id: input.assigned_membership_id,
      });
    }
  }

  revalidatePath("/tarefas");
  revalidatePath("/");
  return { success: true, data };
}

export async function updateInspectionCaseAction(
  organizationId: string,
  caseId: string,
  input: {
    title: string;
    target_entity: string;
    location_text?: string;
    scope?: string;
    priority?: "low" | "normal" | "high" | "urgent";
    findings?: string;
    action_taken?: string;
    status?: string;
  }
) {
  if (!caseId || !UUID_REGEX.test(caseId)) {
    return { success: false, error: "ID de fiscalização inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const parsedStatus = input.status ? InspectionStatusSchema.safeParse(input.status) : null;
  const { data, error } = await supabase
    .from("inspection_cases")
    .update({
      title: input.title.trim(),
      target_entity: input.target_entity.trim(),
      location_text: input.location_text?.trim() || null,
      scope: input.scope?.trim() || null,
      priority:
        input.priority === "low" || input.priority === "normal" || input.priority === "high" || input.priority === "urgent"
          ? input.priority
          : "normal",
      findings: input.findings?.trim() || null,
      action_taken: input.action_taken?.trim() || null,
      ...(parsedStatus?.success ? { status: parsedStatus.data } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", caseId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Caso não encontrado." };
  revalidatePath("/fiscalizacao");
  return { success: true, data };
}

export async function deleteInspectionCaseAction(organizationId: string, caseId: string) {
  if (!caseId || !UUID_REGEX.test(caseId)) {
    return { success: false, error: "ID inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) return { success: false, error: auth.error };

  const { error } = await supabase
    .from("inspection_cases")
    .delete()
    .eq("id", caseId)
    .eq("organization_id", organizationId);
  if (error) return { success: false, error: error.message };
  revalidatePath("/fiscalizacao");
  return { success: true };
}

export async function updateParticipationProposalAction(
  organizationId: string,
  proposalId: string,
  input: {
    title: string;
    description: string;
    category: string;
  }
) {
  if (!proposalId || !UUID_REGEX.test(proposalId)) {
    return { success: false, error: "ID inválido." };
  }
  const catParsed = ParticipationCategorySchema.safeParse(input.category);
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const { data, error } = await supabase
    .from("popular_participation")
    .update({
      title: input.title.trim(),
      description: input.description.trim(),
      category: catParsed.success ? catParsed.data : "other",
    })
    .eq("id", proposalId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Sugestão não encontrada." };
  revalidatePath("/participacao");
  return { success: true, data };
}

export async function deleteParticipationProposalAction(organizationId: string, proposalId: string) {
  if (!proposalId || !UUID_REGEX.test(proposalId)) {
    return { success: false, error: "ID inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) return { success: false, error: auth.error };

  const { error } = await supabase
    .from("popular_participation")
    .delete()
    .eq("id", proposalId)
    .eq("organization_id", organizationId);
  if (error) return { success: false, error: error.message };
  revalidatePath("/participacao");
  return { success: true };
}

export async function updateSmartRecipientAction(
  organizationId: string,
  recipientId: string,
  input: z.input<typeof SmartRecipientSchema>
) {
  if (!recipientId || !UUID_REGEX.test(recipientId)) {
    return { success: false, error: "ID inválido." };
  }
  const parsed = SmartRecipientSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Dados inválidos." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) return { success: false, error: auth.error };

  const rawUrl = parsed.data.officialSourceUrl?.trim() || "";
  const safeSourceUrl = rawUrl ? safeHttpUrl(rawUrl) : null;
  if (rawUrl && !safeSourceUrl) {
    return { success: false, error: "URL oficial inválida." };
  }

  const { data, error } = await supabase
    .from("smart_recipients")
    .update({
      name: parsed.data.name,
      role_title: parsed.data.roleTitle,
      institution: parsed.data.institution,
      unit: parsed.data.unit || null,
      email: parsed.data.email || null,
      protocol_channel: parsed.data.protocolChannel,
      accepted_signature_level: parsed.data.acceptedSignatureLevel,
      official_source_url: safeSourceUrl,
      updated_by: auth.user.id,
    })
    .eq("id", recipientId)
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Destinatário não encontrado." };

  const admin = getAdminSupabase() ?? supabase;
  const chamberId = await resolveChamberOrgId(admin, organizationId);
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "recipient",
    entityId: recipientId,
    entityLabel: `${data.name} — ${data.institution}`,
    action: "updated",
    summary: `Destinatário atualizado: ${data.name}`,
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/destinatarios");
  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/historico");
  return { success: true, data };
}

export async function updateDocumentProtocolAction(
  organizationId: string,
  protocolId: string,
  input: {
    documentId?: string;
    recipientId?: string | null;
    protocolNumber: string;
    channel: string;
    status: string;
    deadlineType: "legal" | "regimental" | "administrative" | "internal" | "estimated";
    deadlineAt?: string | null;
    notes?: string | null;
  }
) {
  if (!protocolId || !UUID_REGEX.test(protocolId)) {
    return { success: false, error: "ID de protocolo inválido." };
  }
  const statusParsed = ProtocolStatusSchema.safeParse(input.status);
  if (!statusParsed.success) return { success: false, error: "Status inválido." };

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const nowIso = new Date().toISOString();
  const deadlineIso = input.deadlineAt ? new Date(`${input.deadlineAt}T18:00:00`).toISOString() : null;
  const { data, error } = await supabase
    .from("document_protocols")
    .update({
      ...(input.documentId && UUID_REGEX.test(input.documentId) ? { document_id: input.documentId } : {}),
      ...(input.recipientId !== undefined
        ? { recipient_id: input.recipientId && UUID_REGEX.test(input.recipientId) ? input.recipientId : null }
        : {}),
      protocol_number: input.protocolNumber.trim(),
      channel: input.channel.trim(),
      status: statusParsed.data,
      ...(statusParsed.data === "submitted" ? { submitted_at: nowIso } : {}),
      ...(statusParsed.data === "confirmed" ? { confirmed_at: nowIso } : {}),
      deadline_type: input.deadlineType,
      deadline_at: deadlineIso,
      notes: input.notes?.trim() || null,
      updated_by: auth.user.id,
    })
    .eq("id", protocolId)
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Protocolo não encontrado." };

  const admin = getAdminSupabase() ?? supabase;
  const chamberId = await resolveChamberOrgId(admin, organizationId);
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "protocol",
    entityId: protocolId,
    entityLabel: data.protocol_number || data.channel,
    action: "updated",
    summary: `Protocolo atualizado: ${data.protocol_number}`,
    afterSnapshot: { status: statusParsed.data, deadline_at: deadlineIso },
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo/historico");
  return { success: true, data };
}

export async function deleteDocumentProtocolAction(organizationId: string, protocolId: string, reason?: string) {
  if (!protocolId || !UUID_REGEX.test(protocolId)) {
    return { success: false, error: "ID inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) return { success: false, error: auth.error };

  const admin = getAdminSupabase() ?? supabase;
  const { data: existing } = await admin
    .from("document_protocols")
    .select("id, protocol_number, channel, status")
    .eq("id", protocolId)
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!existing) return { success: false, error: "Protocolo não encontrado." };

  const deleteReason = reason?.trim() || "Protocolo movido para Arquivo/Lixeira.";
  const { error } = await admin
    .from("document_protocols")
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: auth.user.id,
      delete_reason: deleteReason,
      updated_by: auth.user.id,
    })
    .eq("id", protocolId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };

  const chamberId = await resolveChamberOrgId(admin, organizationId);
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "protocol",
    entityId: protocolId,
    entityLabel: existing.protocol_number || existing.channel,
    action: "soft_deleted",
    summary: `Protocolo arquivado/excluído: ${existing.protocol_number || existing.channel}`,
    reason: deleteReason,
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function listTeamMembersWithEmailsAction(organizationId: string) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { strictLeadership: true });
  if (!auth.ok) return { success: false, error: auth.error, data: [] };

  const adminDb = getAdminSupabase();
  if (!adminDb) return { success: true, data: [] };

  const { data: memRows } = await adminDb
    .from("memberships")
    .select("user_id")
    .eq("organization_id", organizationId)
    .limit(200);

  const uniqueUserIds = Array.from(
    new Set((memRows ?? []).map((m: any) => String(m.user_id || "")).filter((id) => UUID_REGEX.test(id)))
  );

  const resolved = await Promise.all(
    uniqueUserIds.map(async (uid) => {
      const { data: uRes } = await adminDb.auth.admin.getUserById(uid).catch(() => ({ data: { user: null } }));
      return { user_id: uid, email: uRes?.user?.email || "" };
    })
  );

  return { success: true, data: resolved };
}

export async function updateTeamMemberProfileAction(
  organizationId: string,
  targetUserId: string,
  input: {
    display_name: string;
    institutional_role?: string;
    phone?: string;
    membershipId?: string;
    role?: string;
    status?: "active" | "suspended";
  }
) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { strictLeadership: true });
  if (!auth.ok) return { success: false, error: auth.error };

  const adminDb = getAdminSupabase();
  const writer = adminDb || supabase;

  if (input.display_name.trim().length >= 2) {
    await writer
      .from("profiles")
      .update({
        display_name: input.display_name.trim(),
        institutional_role: input.institutional_role?.trim() || null,
        phone: input.phone?.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", targetUserId);
  }

  if (input.membershipId && UUID_REGEX.test(input.membershipId)) {
    const patch: Record<string, unknown> = {};
    const parsedRole = input.role ? TeamRoleSchema.safeParse(input.role) : null;
    if (parsedRole?.success) {
      patch.role = parsedRole.data;
    }
    if (input.status === "active" || input.status === "suspended") {
      patch.status = input.status;
    }
    if (Object.keys(patch).length > 0) {
      await writer
        .from("memberships")
        .update(patch)
        .eq("id", input.membershipId)
        .eq("organization_id", organizationId);
    }
  }

  revalidatePath("/equipe");
  return { success: true };
}

export async function upsertDemandCategoryAction(
  organizationId: string,
  input: {
    id?: string;
    name: string;
    category_key: string;
    description?: string;
    sla_hours: number;
    is_active: boolean;
  }
) {
  if (input.name.trim().length < 2 || !/^[a-z0-9_-]{2,40}$/i.test(input.category_key.trim())) {
    return { success: false, error: "Informe nome e chave válida (ex: saude_rural)." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) return { success: false, error: auth.error };

  const payload = {
    organization_id: organizationId,
    name: input.name.trim(),
    category_key: input.category_key.trim().toLowerCase(),
    description: input.description?.trim() || null,
    sla_hours: Math.max(1, Math.min(720, Math.round(input.sla_hours || 48))),
    is_active: input.is_active,
  };

  const { data, error } =
    input.id && UUID_REGEX.test(input.id)
      ? await supabase
          .from("demand_categories")
          .update(payload)
          .eq("id", input.id)
          .eq("organization_id", organizationId)
          .select("*")
          .single()
      : await supabase.from("demand_categories").insert(payload).select("*").single();

  if (error) return { success: false, error: error.message };
  revalidatePath("/configuracoes");
  revalidatePath("/demandas");
  return { success: true, data };
}

const ParliamentaryAmendmentSchema = z.object({
  id: z.string().uuid().optional(),
  legislative_item_id: z.string().uuid().optional().nullable(),
  fiscal_year: z.number().int().min(2020).max(2100),
  amendment_number: z.string().trim().min(2).max(60),
  code_digit: z.union([z.literal(6), z.literal(7)]),
  title: z.string().trim().min(3).max(220),
  beneficiary_entity: z.string().trim().min(2).max(220),
  beneficiary_cnpj: z.string().trim().max(32).optional(),
  area: z.enum([
    "saude",
    "educacao",
    "infraestrutura",
    "assistencia_social",
    "cultura_esporte",
    "agricultura",
    "outros",
  ]),
  is_health_mandatory: z.boolean().optional(),
  allocated_amount: z.number().min(0),
  executed_amount: z.number().min(0).optional(),
  status: z.enum([
    "planejada",
    "protocolada",
    "aprovada_loa",
    "impedimento_tecnico",
    "remanejada",
    "em_execucao",
    "liquidada",
    "cancelada",
  ]),
  technical_impediment_reason: z.string().trim().max(1500).optional(),
  executive_justification_deadline: z.string().trim().max(20).optional(),
  reallocation_deadline: z.string().trim().max(20).optional(),
  executive_pl_deadline: z.string().trim().max(20).optional(),
  chamber_deliberation_deadline: z.string().trim().max(20).optional(),
  notes: z.string().trim().max(2000).optional(),
});

export type ParliamentaryAmendmentInput = z.infer<typeof ParliamentaryAmendmentSchema>;

export async function listParliamentaryAmendmentsAction(
  organizationId: string,
  fiscalYear?: number
) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false, error: "Organização inválida.", data: [] as any[] };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error, data: [] as any[] };

  let query = supabase
    .from("parliamentary_amendments")
    .select("*")
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .order("fiscal_year", { ascending: false })
    .order("created_at", { ascending: false });

  if (fiscalYear && Number.isInteger(fiscalYear)) {
    query = query.eq("fiscal_year", fiscalYear);
  }

  const { data, error } = await query;
  if (error) return { success: false, error: error.message, data: [] as any[] };
  return { success: true, data: data ?? [] };
}

export async function upsertParliamentaryAmendmentAction(
  organizationId: string,
  input: ParliamentaryAmendmentInput
) {
  const parsed = ParliamentaryAmendmentSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: "Dados inválidos da emenda impositiva." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const workspaceId = await resolveDefaultWorkspaceId(supabase, organizationId);
  const v = parsed.data;
  const isHealth = v.area === "saude" ? true : Boolean(v.is_health_mandatory);

  const payload = {
    organization_id: organizationId,
    workspace_id: workspaceId || null,
    legislative_item_id: v.legislative_item_id ?? null,
    fiscal_year: v.fiscal_year,
    amendment_number: v.amendment_number,
    code_digit: v.code_digit,
    title: v.title,
    beneficiary_entity: v.beneficiary_entity,
    beneficiary_cnpj: v.beneficiary_cnpj || null,
    area: v.area,
    is_health_mandatory: isHealth,
    allocated_amount: v.allocated_amount,
    executed_amount: v.executed_amount ?? 0,
    status: v.status,
    technical_impediment_reason: v.technical_impediment_reason || null,
    executive_justification_deadline: v.executive_justification_deadline || null,
    reallocation_deadline: v.reallocation_deadline || null,
    executive_pl_deadline: v.executive_pl_deadline || null,
    chamber_deliberation_deadline: v.chamber_deliberation_deadline || null,
    notes: v.notes || null,
    updated_by: auth.user.id,
  };

  const { data, error } = v.id
    ? await supabase
        .from("parliamentary_amendments")
        .update(payload)
        .eq("id", v.id)
        .eq("organization_id", organizationId)
        .is("deleted_at", null)
        .select("*")
        .single()
    : await supabase
        .from("parliamentary_amendments")
        .insert({ ...payload, created_by: auth.user.id })
        .select("*")
        .single();

  if (error) return { success: false, error: error.message };

  const admin = getAdminSupabase() ?? supabase;
  const chamberId = await resolveChamberOrgId(admin, organizationId);
  if (data?.id) {
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId,
      entityType: "amendment",
      entityId: String(data.id),
      entityLabel: `Emenda ${data.amendment_number}/${data.fiscal_year}`,
      action: v.id ? "updated" : "created",
      summary: v.id
        ? `Emenda impositiva editada: ${data.amendment_number}/${data.fiscal_year}`
        : `Emenda impositiva criada: ${data.amendment_number}/${data.fiscal_year}`,
      afterSnapshot: { allocated_amount: data.allocated_amount, status: data.status, area: data.area },
      actorUserId: auth.user.id,
    });
  }

  revalidatePath("/legislativo/emendas");
  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo/historico");
  return { success: true, data };
}

export async function deleteParliamentaryAmendmentAction(
  organizationId: string,
  amendmentId: string,
  reason?: string
) {
  if (!UUID_REGEX.test(amendmentId)) {
    return { success: false, error: "ID da emenda inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) return { success: false, error: auth.error };

  const admin = getAdminSupabase() ?? supabase;
  const { data: existing } = await admin
    .from("parliamentary_amendments")
    .select("id, amendment_number, fiscal_year, title")
    .eq("id", amendmentId)
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!existing) return { success: false, error: "Emenda não encontrada." };

  const deleteReason = reason?.trim() || "Emenda removida para Arquivo/Lixeira.";
  const { error } = await admin
    .from("parliamentary_amendments")
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: auth.user.id,
      delete_reason: deleteReason,
      updated_by: auth.user.id,
    })
    .eq("id", amendmentId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };

  const chamberId = await resolveChamberOrgId(admin, organizationId);
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "amendment",
    entityId: amendmentId,
    entityLabel: `Emenda ${existing.amendment_number}/${existing.fiscal_year}`,
    action: "soft_deleted",
    summary: `Emenda impositiva removida: ${existing.amendment_number}/${existing.fiscal_year}`,
    reason: deleteReason,
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/emendas");
  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function saveChamberFiscalRclAction(
  organizationId: string,
  fiscalYear: number,
  rclAmount: number
) {
  if (!UUID_REGEX.test(organizationId) || !Number.isFinite(rclAmount) || rclAmount < 0) {
    return { success: false, error: "Parâmetros financeiros inválidos." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) return { success: false, error: auth.error };

  const admin = getAdminSupabase() ?? supabase;
  const chamberId = await resolveChamberOrgId(admin, organizationId);
  const { data: cfg } = await admin
    .from("chamber_governance_configs")
    .select("fiscal_rcl_by_year")
    .eq("organization_id", chamberId)
    .maybeSingle();

  const nextMap = {
    ...((cfg?.fiscal_rcl_by_year as Record<string, number>) || {}),
    [String(fiscalYear)]: rclAmount,
  };

  const { error } = await admin
    .from("chamber_governance_configs")
    .update({ fiscal_rcl_by_year: nextMap, updated_by: auth.user.id })
    .eq("organization_id", chamberId);

  if (error) return { success: false, error: error.message };

  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "governance_config",
    entityId: chamberId,
    entityLabel: `RCL ${fiscalYear}`,
    action: "updated",
    summary: `RCL base de ${fiscalYear} atualizada para cálculo das emendas impositivas.`,
    afterSnapshot: { fiscal_year: fiscalYear, rcl_amount: rclAmount },
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/emendas");
  return { success: true, fiscal_rcl_by_year: nextMap };
}

export async function createManualDeadlineAction(
  organizationId: string,
  input: {
    title: string;
    documentId?: string | null;
    protocolNumber: string;
    channel?: string;
    deadlineType: "legal" | "regimental" | "administrative" | "internal" | "estimated";
    deadlineAt: string;
    notes?: string | null;
  }
) {
  if (!UUID_REGEX.test(organizationId)) return { success: false, error: "Organização inválida." };
  const cleanTitle = input.title?.trim();
  const cleanProtocol = input.protocolNumber?.trim();
  if (!cleanTitle || cleanTitle.length < 3) return { success: false, error: "Informe o título do prazo." };
  if (!cleanProtocol) return { success: false, error: "Informe o número de referência/protocolo." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.deadlineAt || "")) {
    return { success: false, error: "Data limite inválida (use AAAA-MM-DD)." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const modCheck = await requireModuleEnabled(organizationId, "legislative");
  if (!modCheck.ok) return { success: false, error: modCheck.error };

  const admin = getAdminSupabase() ?? supabase;
  let documentId = input.documentId && UUID_REGEX.test(input.documentId) ? input.documentId : null;

  if (!documentId) {
    const workspaceId = await resolveDefaultWorkspaceId(admin, organizationId);
    if (!workspaceId) {
      return { success: false, error: "Workspace ativo da organização não encontrado." };
    }
    const year = new Date().getFullYear();
    const numSuffix = `${Math.floor(100 + Math.random() * 899)}`;
    const { data: createdItem, error: itemErr } = await admin
      .from("legislative_items")
      .insert({
        organization_id: organizationId,
        workspace_id: workspaceId,
        type: "official_letter",
        document_family: "expediente_externo",
        number: `PRZ-${numSuffix}`,
        year,
        title: cleanTitle,
        summary: input.notes?.trim() || `Controle de prazo: ${cleanTitle}`,
        content: input.notes?.trim() || cleanTitle,
        status: "protocol_submitted",
        created_by: auth.user.id,
        updated_by: auth.user.id,
      })
      .select("id")
      .single();
    if (itemErr || !createdItem) {
      return { success: false, error: itemErr?.message || "Erro ao vincular propositura ao prazo." };
    }
    documentId = String(createdItem.id);
  }

  const deadlineIso = new Date(`${input.deadlineAt}T18:00:00`).toISOString();
  const { data, error } = await admin
    .from("document_protocols")
    .insert({
      organization_id: organizationId,
      document_id: documentId,
      protocol_number: cleanProtocol,
      channel: input.channel?.trim() || "controle_regimental",
      status: "submitted",
      submitted_at: new Date().toISOString(),
      deadline_type: input.deadlineType,
      deadline_at: deadlineIso,
      notes: `${cleanTitle}${input.notes?.trim() ? ` — ${input.notes.trim()}` : ""}`,
      updated_by: auth.user.id,
    })
    .select("*")
    .single();

  if (error || !data) return { success: false, error: error?.message || "Erro ao registrar prazo." };

  const chamberId = await resolveChamberOrgId(admin, organizationId);
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "deadline",
    entityId: String(data.id),
    entityLabel: `${cleanProtocol} — ${cleanTitle}`,
    action: "created",
    summary: `Prazo regimental registrado até ${input.deadlineAt}: ${cleanTitle}.`,
    afterSnapshot: { deadline_at: deadlineIso, deadline_type: input.deadlineType },
    actorUserId: auth.user.id,
  });

  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/historico");
  return { success: true, data };
}

export async function extendDeadlineAction(
  organizationId: string,
  input: {
    source: "protocolo" | "emenda" | "autografo";
    recordId: string;
    newDeadlineDate: string;
    reason: string;
    amendmentField?: "execution" | "impediment";
    amendmentColumn?:
      | "executive_justification_deadline"
      | "reallocation_deadline"
      | "executive_pl_deadline"
      | "chamber_deliberation_deadline";
  }
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(input.recordId)) {
    return { success: false, error: "Identificador inválido." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.newDeadlineDate || "")) {
    return { success: false, error: "Nova data inválida." };
  }
  const cleanReason = input.reason?.trim();
  if (!cleanReason || cleanReason.length < 3) {
    return { success: false, error: "Informe a justificativa da prorrogação de prazo." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const admin = getAdminSupabase() ?? supabase;
  const chamberId = await resolveChamberOrgId(admin, organizationId);

  if (input.source === "protocolo") {
    const newIso = new Date(`${input.newDeadlineDate}T18:00:00`).toISOString();
    const { data: curr } = await admin
      .from("document_protocols")
      .select("id, protocol_number, deadline_at, notes")
      .eq("id", input.recordId)
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!curr) return { success: false, error: "Protocolo não localizado." };

    const { error } = await admin
      .from("document_protocols")
      .update({
        deadline_at: newIso,
        notes: curr.notes ? `${curr.notes} | Prorrogado: ${cleanReason}` : `Prorrogado: ${cleanReason}`,
        updated_by: auth.user.id,
      })
      .eq("id", input.recordId)
      .eq("organization_id", organizationId);
    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId,
      entityType: "deadline",
      entityId: input.recordId,
      entityLabel: String(curr.protocol_number || "Protocolo"),
      action: "updated",
      summary: `Prazo do protocolo ${curr.protocol_number} prorrogado para ${input.newDeadlineDate}.`,
      reason: cleanReason,
      beforeSnapshot: { deadline_at: curr.deadline_at },
      afterSnapshot: { deadline_at: newIso },
      actorUserId: auth.user.id,
    });
  } else if (input.source === "emenda") {
    const { data: curr } = await admin
      .from("parliamentary_amendments")
      .select(
        "id, amendment_number, fiscal_year, executive_justification_deadline, reallocation_deadline, executive_pl_deadline, chamber_deliberation_deadline"
      )
      .eq("id", input.recordId)
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!curr) return { success: false, error: "Emenda não localizada." };

    const col =
      input.amendmentColumn ??
      (input.amendmentField === "impediment"
        ? curr.reallocation_deadline && !curr.executive_justification_deadline
          ? "reallocation_deadline"
          : "executive_justification_deadline"
        : curr.executive_pl_deadline && !curr.chamber_deliberation_deadline
          ? "executive_pl_deadline"
          : "chamber_deliberation_deadline");

    const { error } = await admin
      .from("parliamentary_amendments")
      .update({
        [col]: input.newDeadlineDate,
        updated_by: auth.user.id,
      })
      .eq("id", input.recordId)
      .eq("organization_id", organizationId);
    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId,
      entityType: "deadline",
      entityId: input.recordId,
      entityLabel: `Emenda ${curr.amendment_number}/${curr.fiscal_year}`,
      action: "updated",
      summary: `Prazo (${col}) da Emenda ${curr.amendment_number}/${curr.fiscal_year} ajustado para ${input.newDeadlineDate}.`,
      reason: cleanReason,
      beforeSnapshot: { column: col, previous_date: (curr as Record<string, unknown>)[col] ?? null },
      afterSnapshot: { column: col, next_date: input.newDeadlineDate },
      actorUserId: auth.user.id,
    });
  } else {
    const { data: curr } = await admin
      .from("chamber_book_entries")
      .select("id, title, executive_deadline")
      .eq("id", input.recordId)
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!curr) return { success: false, error: "Autógrafo não localizado." };

    const { error } = await admin
      .from("chamber_book_entries")
      .update({
        executive_deadline: input.newDeadlineDate,
        updated_by: auth.user.id,
      })
      .eq("id", input.recordId)
      .eq("chamber_organization_id", chamberId);
    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId: chamberId,
      entityType: "deadline",
      entityId: input.recordId,
      entityLabel: String(curr.title),
      action: "updated",
      summary: `Prazo Executivo do autógrafo "${curr.title}" atualizado para ${input.newDeadlineDate}.`,
      reason: cleanReason,
      beforeSnapshot: { executive_deadline: curr.executive_deadline },
      afterSnapshot: { executive_deadline: input.newDeadlineDate },
      actorUserId: auth.user.id,
    });
  }

  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/emendas");
  revalidatePath("/legislativo/livros");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function completeDeadlineAction(
  organizationId: string,
  input: {
    source: "protocolo" | "emenda" | "autografo";
    recordId: string;
    note?: string;
  }
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(input.recordId)) {
    return { success: false, error: "Identificador inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) return { success: false, error: auth.error };

  const admin = getAdminSupabase() ?? supabase;
  const chamberId = await resolveChamberOrgId(admin, organizationId);
  const nowIso = new Date().toISOString();

  if (input.source === "protocolo") {
    const { data: curr, error } = await admin
      .from("document_protocols")
      .update({
        status: "confirmed",
        confirmed_at: nowIso,
        ...(input.note?.trim() ? { notes: input.note.trim() } : {}),
        updated_by: auth.user.id,
      })
      .eq("id", input.recordId)
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .select("id, protocol_number")
      .maybeSingle();
    if (error || !curr) return { success: false, error: error?.message || "Protocolo não encontrado." };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId,
      entityType: "deadline",
      entityId: input.recordId,
      entityLabel: String(curr.protocol_number || "Protocolo"),
      action: "status_changed",
      summary: `Prazo do protocolo ${curr.protocol_number} concluído (confirmado).`,
      reason: input.note?.trim() || null,
      actorUserId: auth.user.id,
    });
  } else if (input.source === "emenda") {
    const { data: curr, error } = await admin
      .from("parliamentary_amendments")
      .update({
        status: "liquidada",
        updated_by: auth.user.id,
      })
      .eq("id", input.recordId)
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .select("id, amendment_number, fiscal_year")
      .maybeSingle();
    if (error || !curr) return { success: false, error: error?.message || "Emenda não encontrada." };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId,
      entityType: "deadline",
      entityId: input.recordId,
      entityLabel: `Emenda ${curr.amendment_number}/${curr.fiscal_year}`,
      action: "status_changed",
      summary: `Prazo/execução da Emenda ${curr.amendment_number}/${curr.fiscal_year} concluído.`,
      reason: input.note?.trim() || null,
      actorUserId: auth.user.id,
    });
  } else {
    const { data: curr, error } = await admin
      .from("chamber_book_entries")
      .update({
        status: "promulgated",
        updated_by: auth.user.id,
      })
      .eq("id", input.recordId)
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .select("id, title")
      .maybeSingle();
    if (error || !curr) return { success: false, error: error?.message || "Autógrafo não encontrado." };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId: chamberId,
      entityType: "deadline",
      entityId: input.recordId,
      entityLabel: String(curr.title),
      action: "status_changed",
      summary: `Prazo do autógrafo "${curr.title}" encerrado/promulgado.`,
      reason: input.note?.trim() || null,
      actorUserId: auth.user.id,
    });
  }

  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/emendas");
  revalidatePath("/legislativo/livros");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

