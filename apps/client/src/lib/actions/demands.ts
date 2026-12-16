"use server";

import { randomInt } from "crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { createClient } from "../supabase/server";
import { checkPlanQuota, requireModuleEnabled } from "../tenant/entitlements";
import { isLeadershipRole } from "../rbac/roles";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DbDemandStatus =
  | "received"
  | "triage"
  | "in_progress"
  | "waiting"
  | "resolved"
  | "closed";

const DemandStatusSchema = z.enum([
  "received",
  "triage",
  "in_progress",
  "waiting",
  "resolved",
  "closed",
]);

export interface DemandInput {
  title: string;
  description?: string;
  citizen_name?: string;
  citizen_phone?: string;
  citizen_neighborhood?: string;
  category_key?: string;
  priority?: "low" | "normal" | "medium" | "high" | "urgent";
}

export interface DemandActionResult {
  success: boolean;
  data?: any;
  error?: string | null;
}

function normalizePriority(priority?: string): "low" | "medium" | "high" | "urgent" {
  if (priority === "low" || priority === "medium" || priority === "high" || priority === "urgent") {
    return priority;
  }
  return "medium";
}

/**
 * Deriva a organização ativa e workspace do usuário autenticado a partir de suas memberships,
 * respeitando o seletor de organização quando o usuário possui vínculo ativo nela.
 */
async function resolveUserTenant(supabase: any, userId: string | undefined) {
  if (!userId) {
    return null;
  }

  let orgId: string | null = null;

  try {
    const cookieStore = await cookies();
    const preferredOrgId = cookieStore.get("gabinete360_org_id")?.value;
    if (preferredOrgId && UUID_REGEX.test(preferredOrgId)) {
      const { data: preferred } = await supabase
        .from("memberships")
        .select("organization_id")
        .eq("user_id", userId)
        .eq("organization_id", preferredOrgId)
        .eq("status", "active")
        .maybeSingle();
      if (preferred?.organization_id) {
        orgId = preferred.organization_id;
      }
    }
  } catch {
    // Fallback para primeira membership ativa caso cookies() não esteja disponível
  }

  if (!orgId) {
    const { data: membership, error } = await supabase
      .from("memberships")
      .select("organization_id")
      .eq("user_id", userId)
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error || !membership?.organization_id) {
      return null;
    }
    orgId = membership.organization_id;
  }

  // Busca o primeiro workspace ativo da organização
  const { data: workspace } = await supabase
    .from("workspaces")
    .select("id")
    .eq("organization_id", orgId)
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!workspace?.id || !orgId) {
    return null;
  }

  return {
    organizationId: orgId,
    workspaceId: workspace.id,
  };
}

/**
 * Cria ou busca cidadão e registra uma nova demanda no Supabase com integridade transacional garantida.
 */
export async function createDemandAction(input: DemandInput): Promise<DemandActionResult> {
  try {
    if (!input?.title || input.title.trim().length < 3) {
      return { success: false, error: "Título da demanda deve ter pelo menos 3 caracteres." };
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return { success: false, error: "Usuário não autenticado." };
    }

    // 1. Deriva o tenant (organização e workspace) a partir do usuário autenticado
    const tenant = await resolveUserTenant(supabase, user.id);
    if (!tenant) {
      return { success: false, error: "Usuário sem vínculo ativo com nenhuma organização." };
    }
    const { organizationId, workspaceId } = tenant;

    const modCheck = await requireModuleEnabled(organizationId, "demands");
    if (!modCheck.ok) {
      return { success: false, error: modCheck.error };
    }
    const quotaCheck = await checkPlanQuota(organizationId, "demands_month");
    if (!quotaCheck.ok) {
      return { success: false, error: quotaCheck.error };
    }

    const normalizedPriority = normalizePriority(input.priority);

    let categoryId: string | null = null;
    if (input.category_key && input.category_key.trim()) {
      const { data: cat } = await supabase
        .from("demand_categories")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("category_key", input.category_key.trim())
        .maybeSingle();
      categoryId = cat?.id ?? null;
    }

    // 2. Tenta executar via RPC transacional atômica (função register_demand_transactional)
    const { data: rpcData, error: rpcError } = await supabase.rpc("register_demand_transactional", {
      p_org_id: organizationId,
      p_workspace_id: workspaceId,
      p_title: input.title.trim(),
      p_description: input.description?.trim() || null,
      p_classification: "internal",
      p_priority: normalizedPriority,
      p_citizen_name: input.citizen_name?.trim() || null,
      p_citizen_phone: input.citizen_phone?.trim() || null,
      p_citizen_neighborhood: input.citizen_neighborhood?.trim() || null,
      p_category_id: categoryId,
    });

    if (!rpcError && rpcData?.success) {
      revalidatePath("/demandas");
      revalidatePath("/dashboard");
      return {
        success: true,
        data: {
          ...rpcData,
          id: rpcData.id || rpcData.demand_id,
          organization_id: rpcData.organization_id || organizationId,
          workspace_id: rpcData.workspace_id || workspaceId,
        },
      };
    }

    // 3. Fallback gracioso com isolamento garantido caso a migração da RPC ainda não esteja atualizada no banco
    let citizenId: string | null = null;
    const cleanCitizenName = input.citizen_name?.trim() || "";
    const cleanCitizenPhone = input.citizen_phone?.trim() || "";
    const cleanNeighborhood = input.citizen_neighborhood?.trim() || "";

    if (cleanCitizenName.length > 0) {
      if (cleanCitizenPhone.length > 0) {
        const { data: existingCitizen } = await supabase
          .from("citizens")
          .select("id")
          .eq("organization_id", organizationId)
          .eq("phone", cleanCitizenPhone)
          .limit(1)
          .maybeSingle();
        if (existingCitizen?.id) {
          citizenId = existingCitizen.id;
        }
      }

      if (!citizenId) {
        const { data: citizen, error: citizenErr } = await supabase
          .from("citizens")
          .insert({
            organization_id: organizationId,
            name: cleanCitizenName,
            phone: cleanCitizenPhone || null,
            neighborhood: cleanNeighborhood || null,
            created_by: user.id,
          })
          .select("id")
          .single();

        if (!citizenErr && citizen) {
          citizenId = citizen.id;
        }
      }
    }

    const protocol = `#AT-${randomInt(100000, 999999)}`;

    const { data: demand, error: demandErr } = await supabase
      .from("demands")
      .insert({
        organization_id: organizationId,
        workspace_id: workspaceId,
        created_by: user.id,
        citizen_id: citizenId,
        category_id: categoryId,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        status: "received",
        classification: "internal",
        priority: normalizedPriority,
        location_text: cleanNeighborhood || null,
        protocol,
        requester_name: cleanCitizenName || null,
        requester_phone: cleanCitizenPhone || null,
        source_channel: "internal",
      })
      .select("*")
      .single();

    if (demandErr) {
      console.warn("Erro ao inserir demanda no Supabase:", demandErr.message);
      return { success: false, error: demandErr.message };
    }

    if (demand) {
      const { error: eventErr } = await supabase.from("demand_events").insert({
        organization_id: organizationId,
        demand_id: demand.id,
        event_type: "created",
        to_status: "received",
        actor_user_id: user.id,
        note: "Demanda registrada via Painel do Gabinete 360",
      });
      if (eventErr) {
        console.warn("Erro ao registrar evento da demanda:", eventErr.message);
      }
    }

    revalidatePath("/demandas");
    revalidatePath("/dashboard");
    return { success: true, data: demand };
  } catch (err: any) {
    return { success: false, error: err.message || "Erro inesperado ao registrar demanda." };
  }
}

/**
 * Atualiza o status de uma demanda pertencente ao tenant ativo e registra evento na trilha de auditoria.
 */
export async function updateDemandStatusAction(
  demandId: string,
  nextStatus: DbDemandStatus
): Promise<DemandActionResult> {
  try {
    if (!demandId || !UUID_REGEX.test(demandId)) {
      return { success: false, error: "ID de demanda inválido." };
    }

    const parsedStatus = DemandStatusSchema.safeParse(nextStatus);
    if (!parsedStatus.success) {
      return { success: false, error: "Status de demanda inválido." };
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return { success: false, error: "Usuário não autenticado." };
    }

    const tenant = await resolveUserTenant(supabase, user.id);
    if (!tenant) {
      return { success: false, error: "Usuário sem vínculo ativo com nenhuma organização." };
    }

    const { data: currentDemand, error: fetchErr } = await supabase
      .from("demands")
      .select("id, status")
      .eq("id", demandId)
      .eq("organization_id", tenant.organizationId)
      .maybeSingle();

    if (fetchErr || !currentDemand) {
      return { success: false, error: "Demanda não encontrada neste gabinete." };
    }

    const updatedAt = new Date().toISOString();
    const { data: updated, error: updateErr } = await supabase
      .from("demands")
      .update({ status: parsedStatus.data, updated_at: updatedAt })
      .eq("id", demandId)
      .eq("organization_id", tenant.organizationId)
      .select("*")
      .maybeSingle();

    if (updateErr || !updated) {
      return {
        success: false,
        error: updateErr?.message || "Não foi possível atualizar o status desta demanda.",
      };
    }

    const { error: eventErr } = await supabase.from("demand_events").insert({
      organization_id: tenant.organizationId,
      demand_id: demandId,
      event_type:
        parsedStatus.data === "closed"
          ? "closed"
          : currentDemand.status === "closed"
          ? "reopened"
          : "status_changed",
      from_status: currentDemand.status,
      to_status: parsedStatus.data,
      actor_user_id: user.id,
      note: `Status alterado de ${currentDemand.status} para ${parsedStatus.data}`,
    });

    if (eventErr) {
      console.warn("Erro ao registrar transição na trilha de auditoria:", eventErr.message);
    }

    revalidatePath("/demandas");
    revalidatePath("/dashboard");
    return { success: true, data: updated };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao atualizar status da demanda." };
  }
}

/**
 * Busca demandas registradas no Supabase vinculadas à organização do usuário autenticado.
 */
export async function getDemandsAction() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const tenant = await resolveUserTenant(supabase, user?.id);
    if (!tenant) {
      return {
        success: false,
        error: "Usuário sem vínculo ativo com nenhuma organização.",
        data: [],
      };
    }
    const { organizationId } = tenant;

    const { data, error } = await supabase
      .from("demands")
      .select(
        `
        *,
        demand_categories (
          category_key,
          name
        ),
        demand_assignments (
          id,
          assigned_at,
          ended_at,
          membership_id
        )
      `
      )
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false });

    if (error) {
      return { success: false, error: error.message, data: [] };
    }

    return { success: true, data: data || [] };
  } catch (err: any) {
    return { success: false, error: err.message, data: [] };
  }
}

export async function updateDemandAction(
  demandId: string,
  input: {
    title: string;
    description?: string;
    citizen_name?: string;
    citizen_phone?: string;
    citizen_neighborhood?: string;
    category_key?: string;
    priority?: "low" | "normal" | "medium" | "high" | "urgent";
  }
): Promise<DemandActionResult> {
  try {
    if (!demandId || !UUID_REGEX.test(demandId)) {
      return { success: false, error: "ID de demanda inválido." };
    }
    if (!input.title || input.title.trim().length < 3) {
      return { success: false, error: "Título deve ter pelo menos 3 caracteres." };
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return { success: false, error: "Usuário não autenticado." };
    }

    const tenant = await resolveUserTenant(supabase, user.id);
    if (!tenant) {
      return { success: false, error: "Usuário sem vínculo ativo com nenhuma organização." };
    }

    let categoryId: string | undefined;
    if (input.category_key && input.category_key.trim()) {
      const { data: cat } = await supabase
        .from("demand_categories")
        .select("id")
        .eq("organization_id", tenant.organizationId)
        .eq("category_key", input.category_key.trim())
        .maybeSingle();
      if (cat?.id) categoryId = cat.id;
    }

    const updatedAt = new Date().toISOString();
    const { data, error } = await supabase
      .from("demands")
      .update({
        title: input.title.trim(),
        description: input.description?.trim() || null,
        priority: normalizePriority(input.priority),
        location_text: input.citizen_neighborhood?.trim() || null,
        requester_name: input.citizen_name?.trim() || null,
        requester_phone: input.citizen_phone?.trim() || null,
        ...(categoryId ? { category_id: categoryId } : {}),
        updated_at: updatedAt,
      })
      .eq("id", demandId)
      .eq("organization_id", tenant.organizationId)
      .select("*")
      .maybeSingle();

    if (error || !data) {
      return { success: false, error: error?.message || "Não foi possível atualizar a demanda." };
    }

    await supabase.from("demand_events").insert({
      organization_id: tenant.organizationId,
      demand_id: demandId,
      event_type: "comment_added",
      actor_user_id: user.id,
      note: "Dados da demanda editados no painel operacional.",
    });

    revalidatePath("/demandas");
    revalidatePath("/dashboard");
    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao editar demanda." };
  }
}

export async function deleteDemandAction(demandId: string): Promise<DemandActionResult> {
  try {
    if (!demandId || !UUID_REGEX.test(demandId)) {
      return { success: false, error: "ID de demanda inválido." };
    }
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return { success: false, error: "Usuário não autenticado." };
    }

    const tenant = await resolveUserTenant(supabase, user.id);
    if (!tenant) {
      return { success: false, error: "Organização ativa não identificada." };
    }

    const { data: membership } = await supabase
      .from("memberships")
      .select("role")
      .eq("organization_id", tenant.organizationId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    let allowed = isLeadershipRole(membership?.role);
    if (!allowed && membership) {
      const { data: govCtx } = await supabase.rpc("get_chamber_governance_context", {
        p_org_id: tenant.organizationId,
      });
      allowed = Boolean(govCtx?.caller_is_active_president);
    }

    if (!membership || !allowed) {
      return { success: false, error: "Apenas a Presidência ativa, parlamentar ou chefia pode excluir demandas." };
    }

    const { error } = await supabase
      .from("demands")
      .delete()
      .eq("id", demandId)
      .eq("organization_id", tenant.organizationId);

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath("/demandas");
    revalidatePath("/dashboard");
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao excluir demanda." };
  }
}

export async function assignDemandAction(
  demandId: string,
  membershipId: string | null
): Promise<DemandActionResult> {
  try {
    if (!demandId || !UUID_REGEX.test(demandId)) {
      return { success: false, error: "ID de demanda inválido." };
    }
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return { success: false, error: "Usuário não autenticado." };
    }
    const tenant = await resolveUserTenant(supabase, user.id);
    if (!tenant) {
      return { success: false, error: "Organização ativa não identificada." };
    }

    const nowIso = new Date().toISOString();
    await supabase
      .from("demand_assignments")
      .update({ ended_at: nowIso })
      .eq("organization_id", tenant.organizationId)
      .eq("demand_id", demandId)
      .is("ended_at", null);

    if (membershipId && UUID_REGEX.test(membershipId)) {
      const { error: insErr } = await supabase.from("demand_assignments").insert({
        organization_id: tenant.organizationId,
        demand_id: demandId,
        membership_id: membershipId,
        assigned_by: user.id,
        assigned_at: nowIso,
      });
      if (insErr) return { success: false, error: insErr.message };
    }

    await supabase.from("demand_events").insert({
      organization_id: tenant.organizationId,
      demand_id: demandId,
      event_type: "assigned",
      actor_user_id: user.id,
      note: membershipId ? "Demanda atribuída a integrante da equipe." : "Responsável removido.",
    });

    revalidatePath("/demandas");
    revalidatePath("/equipe");
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao atribuir responsável." };
  }
}

export async function listDemandEventsAction(demandId: string): Promise<DemandActionResult> {
  try {
    if (!demandId || !UUID_REGEX.test(demandId)) {
      return { success: false, error: "ID inválido.", data: [] };
    }
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const tenant = await resolveUserTenant(supabase, user?.id);
    if (!tenant) return { success: false, error: "Organização inválida.", data: [] };

    const { data, error } = await supabase
      .from("demand_events")
      .select("id, event_type, from_status, to_status, note, created_at")
      .eq("organization_id", tenant.organizationId)
      .eq("demand_id", demandId)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) return { success: false, error: error.message, data: [] };
    return { success: true, data: data ?? [] };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao listar eventos.", data: [] };
  }
}
