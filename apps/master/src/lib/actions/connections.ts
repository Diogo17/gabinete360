"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient, createClient } from "../supabase/server";
import { cpQuery } from "../supabase/control-plane";
import { findActiveMasterAdmin } from "../auth/master-admin";
import { hasMasterPermission, logPlatformAuditEvent, MASTER_PERMISSIONS } from "../rbac";
import { ensureOrganizationOperationalDefaults } from "./provision-helpers";

function safeHttpUrl(value: string | undefined, allowRelative = false): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (allowRelative && trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

async function requireMasterAdmin(
  requiredPermission?: string
): Promise<{ ok: true; userId: string; adminId: string } | { ok: false; error: string }> {
  const userClient = await createClient();
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user) {
    return { ok: false, error: "Não autorizado. Faça login no Painel Master." };
  }

  const adminCheck = await findActiveMasterAdmin(user.id);
  if (!adminCheck.configured) {
    return { ok: false, error: "Configuração administrativa ausente no servidor." };
  }
  if (!adminCheck.admin) {
    return { ok: false, error: "Acesso negado. Usuário não é administrador ativo da plataforma." };
  }

  const { data: aalData } = await userClient.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalData?.currentLevel !== "aal2") {
    return { ok: false, error: "AAL2_REQUIRED: Verificação MFA TOTP obrigatória para esta ação." };
  }

  if (requiredPermission && !hasMasterPermission(adminCheck.admin, requiredPermission)) {
    return { ok: false, error: `Acesso negado: permissão ${requiredPermission} requerida.` };
  }

  return { ok: true, userId: user.id, adminId: adminCheck.admin.id };
}

export interface ConnectionConfigInput {
  organizationId?: string;
  platformTenantId?: string | null;
  parentChamberOrgId?: string | null;
  name: string;
  slug: string;
  kind: "individual" | "chamber";
  municipality: string;
  state: string;
  status?: "active" | "suspended";
  parliamentarianName?: string;
  avatarUrl?: string;
  description?: string;
  agendaSyncUrl?: string;
}

export interface LegislativeLinkInput {
  organizationId: string;
  kind: "indicacao" | "projeto_lei" | "requerimento" | "mocao" | "emenda";
  number: string;
  title: string;
  description?: string;
  externalUrl?: string;
  authorName?: string;
}

const KIND_TO_DB_TYPE: Record<LegislativeLinkInput["kind"], string> = {
  indicacao: "indication",
  projeto_lei: "bill_project",
  requerimento: "requirement",
  mocao: "motion",
  emenda: "amendment",
};

/**
 * Cria ou atualiza uma conexão/organização a partir do Painel Master,
 * incluindo foto (avatar_url), descrição e URL de sincronização da agenda.
 */
export async function upsertConnectionConfig(input: ConnectionConfigInput) {
  try {
    const auth = await requireMasterAdmin(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
    if (!auth.ok) {
      return { success: false, error: auth.error };
    }

    const supabase = await createAdminClient();
    const cleanSlug = input.slug.trim().toLowerCase();

    if (input.kind === "individual" && !input.organizationId && !input.parentChamberOrgId) {
      return {
        success: false,
        error: "Todo gabinete individual de vereador precisa estar vinculado a uma Câmara Municipal.",
      };
    }

    if (input.parentChamberOrgId) {
      const { data: parentChamber } = await supabase
        .from("organizations")
        .select("id, kind")
        .eq("id", input.parentChamberOrgId)
        .maybeSingle();
      if (!parentChamber || parentChamber.kind !== "chamber") {
        return {
          success: false,
          error: "Câmara Municipal vinculada inválida.",
        };
      }
    }

    const payload: Record<string, unknown> = {
      name: input.name.trim(),
      slug: cleanSlug,
      kind: input.kind,
      municipality: input.municipality.trim(),
      state: input.state.trim().toUpperCase(),
      parliamentarian_name: input.parliamentarianName?.trim() || null,
      avatar_url: safeHttpUrl(input.avatarUrl, true),
      description: input.description?.trim() || null,
      agenda_sync_url: safeHttpUrl(input.agendaSyncUrl),
      status: input.status || "active",
      parent_chamber_org_id: input.kind === "chamber" ? null : input.parentChamberOrgId ?? null,
    };

    if (input.platformTenantId) {
      payload.platform_tenant_id = input.platformTenantId;
    }

    const query = input.organizationId
      ? supabase.from("organizations").update(payload).eq("id", input.organizationId).select().single()
      : supabase.from("organizations").insert(payload).select().single();

    const { data, error } = await query;
    if (error) {
      return { success: false, error: error.message };
    }

    if (data?.id) {
      await ensureOrganizationOperationalDefaults(supabase, {
        organizationId: data.id,
        name: input.name.trim(),
        slug: cleanSlug,
        kind: input.kind,
        municipality: input.municipality.trim(),
        state: input.state.trim().toUpperCase(),
        parliamentarianName: input.parliamentarianName?.trim() || null,
        portalSlug: cleanSlug,
      });

      const linkedTenantId = input.platformTenantId || data?.platform_tenant_id || null;
      if (input.organizationId && linkedTenantId) {
        const tenantStatus = (input.status || data.status) === "suspended" ? "suspended" : "active";
        await cpQuery(supabase, "platform_tenants", (t) =>
          t
            .update({
              name: input.name.trim(),
              slug: cleanSlug,
              status: tenantStatus,
              updated_at: new Date().toISOString(),
            })
            .eq("id", linkedTenantId)
        );
      }
    }

    revalidatePath("/tenants");
    await logPlatformAuditEvent({
      actorAdminId: auth.adminId,
      action: input.organizationId ? "organization.update" : "organization.create",
      resourceType: "organizations",
      resourceId: data?.id,
      tenantId: input.platformTenantId || data?.platform_tenant_id || null,
      metadata: { slug: cleanSlug, kind: input.kind, status: payload.status },
    });

    revalidatePath("/organizacoes");
    revalidatePath("/clientes");
    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao salvar configuração da conexão." };
  }
}

/**
 * Adiciona uma indicação, projeto ou projeto de lei com link externo a partir do Painel Master.
 */
export async function addLegislativeItemFromMaster(input: LegislativeLinkInput) {
  try {
    const auth = await requireMasterAdmin(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
    if (!auth.ok) {
      return { success: false, error: auth.error };
    }

    const supabase = await createAdminClient();
    const { data: workspace } = await supabase
      .from("workspaces")
      .select("id")
      .eq("organization_id", input.organizationId)
      .eq("status", "active")
      .limit(1)
      .maybeSingle();

    if (!workspace?.id) {
      return { success: false, error: "Organização sem workspace ativo." };
    }

    const yearMatch = input.number.match(/\b(20\d{2})\b/)?.[1];

    const { data, error } = await supabase
      .from("legislative_items")
      .insert({
        organization_id: input.organizationId,
        workspace_id: workspace.id,
        type: KIND_TO_DB_TYPE[input.kind] || "bill_project",
        number: input.number,
        year: yearMatch ? Number(yearMatch) : new Date().getFullYear(),
        title: input.title,
        summary: input.description || input.title,
        official_source_url: safeHttpUrl(input.externalUrl),
        authorship: input.authorName || null,
        status: "protocol_submitted",
        is_public: true,
        created_by: auth.userId,
      })
      .select()
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath("/organizacoes");
    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao adicionar item legislativo." };
  }
}
