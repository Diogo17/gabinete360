import { cpQuery } from "../supabase/control-plane";

export const DEFAULT_DEMAND_CATEGORIES = [
  {
    category_key: "infraestrutura",
    name: "Infraestrutura e Obras",
    description: "Pavimentação, iluminação pública, estradas vicinais e saneamento",
    icon: "construction",
    color: "#0284c7",
    sla_hours: 72,
    is_active: true,
  },
  {
    category_key: "saude",
    name: "Saúde e Saneamento",
    description: "UBS, medicamentos, agendamentos médicos e vigilância sanitária",
    icon: "heart-pulse",
    color: "#16a34a",
    sla_hours: 24,
    is_active: true,
  },
  {
    category_key: "educacao",
    name: "Educação e Cultura",
    description: "Escolas municipais, creches, transporte escolar e esporte",
    icon: "graduation-cap",
    color: "#ca8a04",
    sla_hours: 48,
    is_active: true,
  },
  {
    category_key: "seguranca",
    name: "Segurança e Trânsito",
    description: "Sinalização viária, patrulhamento e iluminação preventiva",
    icon: "shield",
    color: "#dc2626",
    sla_hours: 48,
    is_active: true,
  },
  {
    category_key: "assistencia",
    name: "Assistência Social",
    description: "CRAS, benefícios eventuais e proteção social",
    icon: "users",
    color: "#7c3aed",
    sla_hours: 48,
    is_active: true,
  },
  {
    category_key: "rural",
    name: "Desenvolvimento Rural",
    description: "Estradas rurais, poços artesianos e assistência ao produtor",
    icon: "sprout",
    color: "#15803d",
    sla_hours: 72,
    is_active: true,
  },
  {
    category_key: "outros",
    name: "Outros Assuntos",
    description: "Demandas administrativas e solicitações diversas",
    icon: "inbox",
    color: "#64748b",
    sla_hours: 72,
    is_active: true,
  },
] as const;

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
  if (planId) {
    const pmRes = await cpQuery<any[]>(adminClient, "platform_plan_modules", (t) =>
      t.select("module_id").eq("plan_id", planId).eq("included", true)
    );
    enabledModuleIds = new Set((pmRes.data ?? []).map((pm: any) => pm.module_id));
  }

  // Caso a matriz plan_modules ainda não esteja mapeada para este plano, habilita os módulos estáveis
  const useFallbackAllActive = enabledModuleIds.size === 0;
  const rows = allModules.map((mod: any) => ({
    tenant_id: tenantId,
    module_id: mod.id,
    status:
      useFallbackAllActive || enabledModuleIds.has(mod.id)
        ? "enabled"
        : "disabled",
    version: 1,
    updated_by: actorAdminId,
  }));

  await cpQuery(adminClient, "tenant_module_entitlements", (t) =>
    t.upsert(rows, { onConflict: "tenant_id,module_id" })
  );
}
