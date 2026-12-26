import { DEFAULT_DEMAND_CATEGORIES } from "@gabinete360/types";
import { cpQuery } from "../supabase/control-plane";

export { DEFAULT_DEMAND_CATEGORIES };

export interface OperationalBootstrapInput {
  organizationId: string;
  name: string;
  slug: string;
  kind: "individual" | "chamber";
  municipality?: string | null;
  state?: string | null;
  parliamentarianName?: string | null;
  party?: string | null;
  chamberName?: string | null;
  portalEnabled?: boolean;
  portalSlug?: string | null;
}

/**
 * Garante workspace inicial, categorias padrão de demandas e perfil do Portal Público
 * para qualquer Câmara Municipal ou Gabinete de Vereador provisionado no Master.
 */
export async function ensureOrganizationOperationalDefaults(
  adminClient: any,
  input: OperationalBootstrapInput
): Promise<{ workspaceId: string | null }> {
  // 1. Workspace padrão se ainda não existir
  const { data: existingWs } = await adminClient
    .from("workspaces")
    .select("id")
    .eq("organization_id", input.organizationId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  let workspaceId: string | null = existingWs?.id ?? null;
  if (!workspaceId) {
    const { data: createdWs } = await adminClient
      .from("workspaces")
      .insert({
        organization_id: input.organizationId,
        name: input.kind === "chamber" ? "Presidência da Câmara" : "Gabinete Principal",
        kind: input.kind === "chamber" ? "presidency" : "cabinet",
        status: "active",
      })
      .select("id")
      .maybeSingle();
    workspaceId = createdWs?.id ?? null;
  }

  // 2. Categorias de demandas padrão se a organização ainda não possuir
  const { data: existingCats } = await adminClient
    .from("demand_categories")
    .select("category_key")
    .eq("organization_id", input.organizationId);

  const existingKeys = new Set((existingCats ?? []).map((c: any) => c.category_key));
  const missingCats = DEFAULT_DEMAND_CATEGORIES.filter((c) => !existingKeys.has(c.category_key));
  if (missingCats.length > 0) {
    await adminClient.from("demand_categories").insert(
      missingCats.map((cat) => ({
        organization_id: input.organizationId,
        ...cat,
      }))
    );
  }

  // 3. Perfil parlamentar & Portal Público padrão se ainda não existir
  const { data: existingProfile } = await adminClient
    .from("parliamentary_profiles")
    .select("id")
    .eq("organization_id", input.organizationId)
    .maybeSingle();

  if (!existingProfile?.id) {
    const cleanCity = (input.municipality || "Município").trim();
    const cleanState = (input.state || "MG").trim().toUpperCase().slice(0, 4);
    const cleanPortalSlug = (input.portalSlug || input.slug).trim().toLowerCase();
    const cleanLegislator = (input.parliamentarianName || input.name).trim();
    const resolvedChamber =
      input.chamberName?.trim() ||
      (input.kind === "chamber" ? input.name : `Câmara Municipal de ${cleanCity}`);

    await adminClient.from("parliamentary_profiles").insert({
      organization_id: input.organizationId,
      default_workspace_id: workspaceId,
      portal_slug: cleanPortalSlug,
      cabinet_name: input.name.trim(),
      jurisdiction: "municipal",
      institution_type: "city_council",
      parliamentary_role: "vereador",
      legislator_name: cleanLegislator,
      full_name: cleanLegislator,
      party: input.party?.trim() || null,
      state: cleanState,
      municipality: cleanCity,
      chamber_name: resolvedChamber,
      portal_enabled: input.portalEnabled ?? true,
      portal_cta_label: `Enviar solicitação para ${cleanLegislator}`,
      neighborhood_placeholder: `Bairro / Comunidade · ${cleanCity}`,
      highlights: [
        "Atendimento direto ao cidadão com número de protocolo",
        "Fiscalização e transparência legislativa em tempo real",
      ],
      status: "active",
    });
  }

  return { workspaceId };
}

/**
 * Sincroniza entitlements padrão para um novo tenant com base no plano contratado.
 */
export async function syncDefaultEntitlementsForTenant(
  adminClient: any,
  tenantId: string,
  planId: string | null,
  actorAdminId: string
): Promise<void> {
  const modulesRes = await cpQuery<any[]>(adminClient, "platform_modules", (t) =>
    t.select("id, module_key, status")
  );
  const allModules = modulesRes.data ?? [];
  if (allModules.length === 0) return;

  let enabledModuleIds = new Set<string>();
  let hasPlanMatrix = false;
  if (planId) {
    const pmRes = await cpQuery<any[]>(adminClient, "platform_plan_modules", (t) =>
      t.select("module_id, default_enabled").eq("plan_id", planId)
    );
    const matrixRows = pmRes.data ?? [];
    if (matrixRows.length > 0) {
      hasPlanMatrix = true;
      enabledModuleIds = new Set(
        matrixRows.filter((pm: any) => pm.default_enabled === true).map((pm: any) => pm.module_id)
      );
    }
  }

  // Fallback somente se a matriz platform_plan_modules não possuir regras para este plano
  const useFallbackAllActive = !hasPlanMatrix;
  const rows = allModules.map((mod: any) => ({
    tenant_id: tenantId,
    module_id: mod.id,
    status:
      useFallbackAllActive || (mod.status === "active" && enabledModuleIds.has(mod.id))
        ? "enabled"
        : "disabled",
    version: 1,
    updated_by: actorAdminId,
  }));

  await cpQuery(adminClient, "tenant_module_entitlements", (t) =>
    t.upsert(rows, { onConflict: "tenant_id,module_id" })
  );
}

/**
 * Sincroniza status operacional (organização, portal parlamentar e workspaces) de forma uniforme.
 */
export async function syncOrganizationOperationalStatus(
  adminClient: any,
  organizationId: string,
  nextStatus: "active" | "suspended"
): Promise<void> {
  await Promise.all([
    adminClient.from("organizations").update({ status: nextStatus }).eq("id", organizationId),
    adminClient
      .from("parliamentary_profiles")
      .update({ status: nextStatus === "active" ? "active" : "inactive" })
      .eq("organization_id", organizationId),
    adminClient
      .from("workspaces")
      .update({ status: nextStatus === "active" ? "active" : "suspended" })
      .eq("organization_id", organizationId),
  ]);
}

/**
 * Remove em ordem segura os registros filhos com ON DELETE RESTRICT antes de excluir uma organização.
 */
export async function deleteOperationalOrganizationCascade(
  adminClient: any,
  organizationId: string
): Promise<{ ok: boolean; error?: string }> {
  const { data: childOrgs } = await adminClient
    .from("organizations")
    .select("id")
    .eq("parent_chamber_org_id", organizationId)
    .limit(1);

  if ((childOrgs ?? []).length > 0) {
    return {
      ok: false,
      error: "Esta Câmara possui gabinetes individuais vinculados. Exclua ou desvincule os gabinetes antes.",
    };
  }

  // Tabelas plenárias e camarárias vinculadas a chamber_organization_id (limpar votos/recibos/cédulas/notas antes das sessões/pautas/vereadores)
  const tablesByChamberId = [
    "plenary_votes",
    "plenary_secret_receipts",
    "plenary_secret_ballots",
    "plenary_discussion_notes",
    "plenary_mesa_candidates",
    "plenary_speakers",
    "plenary_attendance",
    "plenary_agenda_items",
    "plenary_display_presets",
    "plenary_sessions",
    "chamber_book_entries",
    "chamber_official_books",
    "chamber_mesa_terms",
    "chamber_councilor_sensitive_docs",
    "chamber_councilors",
    "chamber_legislatures",
  ];

  for (const tbl of tablesByChamberId) {
    await adminClient.from(tbl).delete().eq("chamber_organization_id", organizationId);
  }

  // Tabelas por organization_id (nota: document_versions e norm_node_versions cascatam via legislative_items / norm_documents)
  const tablesByOrgId = [
    "report_access_grants",
    "reports",
    "demand_assignments",
    "demand_attachments",
    "demand_events",
    "task_assignments",
    "tasks",
    "inspection_cases",
    "popular_participation_votes",
    "popular_participation",
    "demands",
    "parliamentary_amendments",
    "document_ingestions",
    "document_approvals",
    "document_protocols",
    "signature_requests",
    "smart_recipients",
    "norm_consolidation_proposals",
    "norm_documents",
    "chamber_governance_configs",
    "legislative_items",
    "agenda_events",
    "citizens",
    "departments",
    "parliamentary_profiles",
    "demand_categories",
    "memberships",
    "workspaces",
  ];

  for (const tbl of tablesByOrgId) {
    await adminClient.from(tbl).delete().eq("organization_id", organizationId);
  }

  const { error } = await adminClient.from("organizations").delete().eq("id", organizationId);
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
