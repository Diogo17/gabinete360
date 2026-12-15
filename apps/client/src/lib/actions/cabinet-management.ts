"use server";

import { randomInt } from "crypto";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "../supabase/server";
import { safeHttpUrl } from "../security/sanitize";
import { citizenSchema, validateForm } from "../validation/schemas";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_ROLES = new Set(["parliamentarian", "chief_of_staff", "owner", "admin"]);

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

async function requireOrgMembership(
  supabase: any,
  organizationId: string,
  options?: { adminOnly?: boolean }
): Promise<
  | { ok: true; user: { id: string }; role: string; membershipId: string }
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

  if (options?.adminOnly && !ADMIN_ROLES.has(membership.role)) {
    return {
      ok: false,
      error: "Permissão insuficiente: ação restrita ao parlamentar ou chefia de gabinete.",
    };
  }

  return { ok: true, user, role: membership.role, membershipId: membership.id };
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

export type DbLegislativeType =
  | "bill_project"
  | "motion"
  | "indication"
  | "requirement"
  | "amendment"
  | "decree"
  | "resolution";

/**
 * CRUD real de Proposituras Legislativas (esquema oficial `public.legislative_items`).
 */
export async function upsertLegislativeItem(
  organizationId: string,
  item: {
    id?: string;
    type: DbLegislativeType;
    number: string;
    year?: number;
    title: string;
    summary: string;
    status?: string;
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
      error: "Apenas o parlamentar ou chefia de gabinete pode publicar matérias no Portal Público.",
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

  const payload = {
    organization_id: organizationId,
    workspace_id: workspaceId,
    type: item.type,
    number: item.number.trim(),
    year: extractedYear,
    title: item.title.trim(),
    summary: item.summary.trim() || item.title.trim(),
    status: item.status || "protocol_submitted",
    protocol_date: item.protocol_date || null,
    official_source_url: safeOfficialUrl,
    authorship: item.authorship || null,
    is_public: item.is_public ?? false,
    is_featured: item.is_featured ?? false,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = item.id
    ? await supabase
        .from("legislative_items")
        .update(payload)
        .eq("id", item.id)
        .eq("organization_id", organizationId)
        .select("*")
        .single()
    : await supabase
        .from("legislative_items")
        .insert({ ...payload, created_by: user.id })
        .select("*")
        .single();

  if (error) return { success: false, error: error.message };
  revalidatePath("/legislativo");
  revalidatePath("/portal");
  revalidatePath("/portal/legislativo");
  return { success: true, data };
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

export async function deleteLegislativeItem(organizationId: string, itemId: string) {
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const { error } = await supabase
    .from("legislative_items")
    .delete()
    .eq("id", itemId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };
  revalidatePath("/legislativo");
  revalidatePath("/portal");
  revalidatePath("/portal/legislativo");
  return { success: true };
}

/**
 * Atualiza papel/acesso ou remove/convida membro da equipe no painel do cliente.
 */
const TeamRoleSchema = z.enum([
  "parliamentarian",
  "chief_of_staff",
  "staff",
  "advisor",
  "intern",
]);

const InviteMemberSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome completo.").max(120),
  email: z.string().trim().email("Informe um e-mail válido."),
  roleTitle: z.string().trim().max(120).optional(),
  role: TeamRoleSchema.default("advisor"),
});

export async function inviteTeamMemberAction(
  organizationId: string,
  input: {
    name: string;
    email: string;
    roleTitle?: string;
    role: "parliamentarian" | "chief_of_staff" | "staff" | "advisor" | "intern";
  }
) {
  const parsed = InviteMemberSchema.safeParse(input);
  if (!parsed.success) {
    const firstMsg = parsed.error.issues[0]?.message || "Dados do convite inválidos.";
    return { success: false, error: firstMsg };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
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
    const usersPage = await adminDb.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const existing = usersPage.data?.users?.find(
      (u) => (u.email || "").toLowerCase() === emailNormalized
    );
    if (existing?.id) {
      targetUserId = existing.id;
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

  revalidatePath("/equipe");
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
  role: "parliamentarian" | "chief_of_staff" | "staff" | "advisor" | "intern"
) {
  if (!membershipId || !UUID_REGEX.test(membershipId)) {
    return { success: false, error: "ID de membro inválido." };
  }
  const parsedRole = TeamRoleSchema.safeParse(role);
  if (!parsedRole.success) {
    return { success: false, error: "Papel RBAC inválido." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  if (membershipId === auth.membershipId && !ADMIN_ROLES.has(parsedRole.data)) {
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
  revalidatePath("/equipe");
  return { success: true };
}

export async function removeTeamMember(organizationId: string, membershipId: string) {
  if (!membershipId || !UUID_REGEX.test(membershipId)) {
    return { success: false, error: "ID de membro inválido." };
  }

  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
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
  revalidatePath("/equipe");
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
    preferred_channel: "whatsapp" | "email" | "phone" | "in_person";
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

  const { data: current } = await supabase
    .from("popular_participation")
    .select("id, votes_count")
    .eq("id", proposalId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!current) {
    return { success: false, error: "Proposta não encontrada." };
  }

  const { data: updated, error } = await supabase
    .from("popular_participation")
    .update({ votes_count: (current.votes_count ?? 0) + 1 })
    .eq("id", proposalId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !updated) {
    return { success: false, error: error?.message || "Erro ao registrar apoio." };
  }

  revalidatePath("/participacao");
  return { success: true, data: updated };
}

export async function convertParticipationToLegislativeAction(
  organizationId: string,
  proposalId: string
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
  const code = `POP-${String(randomInt(100, 9999)).padStart(4, "0")}/${year}`;

  const { data: legItem, error: legErr } = await supabase
    .from("legislative_items")
    .insert({
      organization_id: organizationId,
      workspace_id: proposal.workspace_id,
      type: "indication",
      number: code,
      year,
      title: proposal.title,
      summary: proposal.description,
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
  const auth = await requireOrgMembership(supabase, organizationId);
  if (!auth.ok) {
    return { success: false, error: auth.error };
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
    })
    .select("*")
    .single();

  if (error || !data) {
    return { success: false, error: error?.message || "Erro ao salvar destinatário oficial." };
  }

  revalidatePath("/legislativo/destinatarios");
  revalidatePath("/legislativo/protocolos");
  return { success: true, data };
}

export async function deleteSmartRecipientAction(organizationId: string, recipientId: string) {
  if (!recipientId || !UUID_REGEX.test(recipientId)) {
    return { success: false, error: "ID de destinatário inválido." };
  }
  const supabase = await createClient();
  const auth = await requireOrgMembership(supabase, organizationId, { adminOnly: true });
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const { error } = await supabase
    .from("smart_recipients")
    .delete()
    .eq("id", recipientId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };
  revalidatePath("/legislativo/destinatarios");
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

  const { data: docExists } = await supabase
    .from("legislative_items")
    .select("id")
    .eq("id", parsed.data.documentId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!docExists) {
    return { success: false, error: "Propositura não encontrada neste gabinete." };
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
    })
    .select("*")
    .single();

  if (error || !data) {
    return { success: false, error: error?.message || "Erro ao registrar protocolo." };
  }

  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo");
  return { success: true, data };
}

export async function updateDocumentProtocolStatusAction(
  organizationId: string,
  protocolId: string,
  status: string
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
    })
    .eq("id", protocolId)
    .eq("organization_id", organizationId)
    .select("*")
    .maybeSingle();

  if (error || !data) {
    return { success: false, error: error?.message || "Protocolo não encontrado." };
  }

  revalidatePath("/legislativo/protocolos");
  return { success: true, data };
}
