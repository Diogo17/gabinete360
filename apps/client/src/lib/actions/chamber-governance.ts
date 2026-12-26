"use server";

import { randomUUID } from "crypto";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { createClient } from "../supabase/server";
import {
  councilorRegistrationSchema,
  councilorUpdateSchema,
  EMAIL_REGEX,
} from "../validation/schemas";
import {
  assertPasswordSecurity,
  DEFAULT_DEMAND_CATEGORIES,
  decryptCpfWithSecret,
  encryptCpfWithSecret,
  formatCpf,
  hashCpfWithSecret,
  maskCpfLgpd,
  normalizeCabinetSlug,
  type ChamberCouncilor,
  type ChamberDeadlineRuleConfig,
  type ChamberGovernanceConfig,
  type ChamberGovernanceContext,
  type ChamberLegislature,
  type ChamberMandateStatus,
  type ChamberMesaRole,
  type ChamberMesaRoleConfig,
  type ChamberMesaTerm,
  type ChamberMesaTermStatus,
} from "@gabinete360/types";
import { getMesaRoleLabel, resolveChamberMesaRoles } from "../legislative/plenary-rules";
import { recordLegislativeHistory } from "../legislative/history";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

function getCpfCryptoSecret(): string {
  return (
    process.env.CPF_ENCRYPTION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "gabinete360-dev-fallback"
  );
}

async function cpAdminQuery<T = any>(
  adminClient: any,
  table: string,
  executor: (tableRef: any) => Promise<{ data: T | null; error: any }>
): Promise<{ data: T | null; error: any }> {
  const cpRes = await executor(adminClient.schema("control_plane").from(table));
  if (!cpRes.error) return cpRes;
  const msg = (cpRes.error?.message || "").toLowerCase();
  if (
    cpRes.error?.code === "PGRST106" ||
    cpRes.error?.code === "42P01" ||
    msg.includes("schema") ||
    msg.includes("does not exist")
  ) {
    return executor(adminClient.from(table));
  }
  return cpRes;
}

function mapCouncilorDbError(rawMessage?: string): string {
  const msg = (rawMessage || "").toLowerCase();
  if (msg.includes("uq_chamber_councilors_legislature_seat")) {
    return "Esta cadeira já está ocupada nesta legislatura. Escolha outra cadeira livre.";
  }
  if (msg.includes("uq_chamber_councilors_legislature_reg")) {
    return "Esta matrícula funcional já está vinculada a outro vereador nesta legislatura.";
  }
  if (msg.includes("uq_councilor_sensitive_docs_chamber_cpf_hash")) {
    return "Este CPF já está cadastrado para outro vereador desta Câmara.";
  }
  if (msg.includes("uq_chamber_councilors_legislature_user")) {
    return "Este e-mail/usuário já possui vínculo como vereador nesta legislatura.";
  }
  if (msg.includes("uq_chamber_councilors_legislature_cabinet")) {
    return "O gabinete selecionado já está vinculado a outro vereador desta legislatura.";
  }
  if (msg.includes("organizations_slug_key") || msg.includes("duplicate key") && msg.includes("slug")) {
    return "O slug escolhido para o gabinete já está em uso. Altere o identificador URL do gabinete.";
  }
  return rawMessage || "Erro ao salvar os dados do parlamentar.";
}

async function findAuthUserIdByEmail(adminClient: any, email: string): Promise<string | null> {
  const { data, error } = await adminClient.rpc("find_auth_user_id_by_email", {
    p_email: email,
  });
  if (!error && typeof data === "string" && UUID_REGEX.test(data)) {
    return data;
  }
  return null;
}

export interface ChamberAdvisorRow {
  membership_id: string;
  organization_id: string;
  organization_name: string;
  user_id: string;
  display_name: string;
  email: string;
  role: string;
  role_title: string;
  status: string;
}

export async function getChamberGovernanceOverviewAction(organizationId: string): Promise<{
  success: boolean;
  error?: string;
  context?: ChamberGovernanceContext;
  legislatures?: ChamberLegislature[];
  councilors?: ChamberCouncilor[];
  freeSeats?: number[];
  mesaTerms?: ChamberMesaTerm[];
  linkedCabinets?: Array<{
    id: string;
    name: string;
    slug: string;
    parliamentarian_name: string | null;
    status: string;
    portal_slug?: string | null;
    portal_enabled?: boolean;
  }>;
  advisors?: ChamberAdvisorRow[];
}> {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false, error: "Organização inválida." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Usuário não autenticado." };
  }

  const { data: rpcData, error: rpcErr } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });

  if (rpcErr || !rpcData?.authorized) {
    return {
      success: false,
      error: rpcErr?.message || "Acesso não autorizado ao contexto institucional da Câmara.",
    };
  }

  const context = rpcData as ChamberGovernanceContext;
  if (!context.has_chamber || !context.chamber?.id) {
    return {
      success: true,
      context,
      legislatures: [],
      councilors: [],
      freeSeats: [],
      mesaTerms: [],
      linkedCabinets: [],
      advisors: [],
    };
  }

  const chamberId = context.chamber.id;
  const adminClient = getAdminSupabase();
  const reader = adminClient ?? supabase;

  const [legRes, councilorsRes, mesaRes, cabinetsRes] = await Promise.all([
    reader
      .from("chamber_legislatures")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .order("starts_on", { ascending: false }),
    reader
      .from("chamber_councilors")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .order("seat_number", { ascending: true, nullsFirst: false })
      .order("parliamentary_name", { ascending: true }),
    reader
      .from("chamber_mesa_terms")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .order("starts_on", { ascending: false }),
    reader
      .from("organizations")
      .select("id, name, slug, parliamentarian_name, status")
      .eq("parent_chamber_org_id", chamberId)
      .order("name", { ascending: true }),
  ]);

  const rawCouncilors = (councilorsRes.data ?? []) as ChamberCouncilor[];
  const rawCabinets = (cabinetsRes.data ?? []) as Array<{
    id: string;
    name: string;
    slug: string;
    parliamentarian_name: string | null;
    status: string;
  }>;

  const cpfPresenceSet = new Set<string>();
  const loginEmailByUserId = new Map<string, string>();
  const portalByOrgId = new Map<string, { portal_slug: string | null; portal_enabled: boolean }>();
  const advisors: ChamberAdvisorRow[] = [];

  if (adminClient) {
    const [sensitiveRes, portalRes] = await Promise.all([
      adminClient
        .from("chamber_councilor_sensitive_docs")
        .select("councilor_id, cpf_encrypted")
        .eq("chamber_organization_id", chamberId),
      rawCabinets.length > 0
        ? adminClient
            .from("parliamentary_profiles")
            .select("organization_id, portal_slug, portal_enabled")
            .in(
              "organization_id",
              rawCabinets.map((c) => c.id)
            )
        : Promise.resolve({ data: [] as any[] }),
    ]);

    for (const row of sensitiveRes.data ?? []) {
      if (row.cpf_encrypted) cpfPresenceSet.add(row.councilor_id);
    }
    for (const p of portalRes.data ?? []) {
      portalByOrgId.set(p.organization_id, {
        portal_slug: p.portal_slug ?? null,
        portal_enabled: Boolean(p.portal_enabled),
      });
    }

    if (context.caller_can_manage_chamber) {
      const userIds = Array.from(
        new Set(rawCouncilors.map((c) => c.user_id).filter((id): id is string => Boolean(id)))
      );
      if (userIds.length > 0) {
        await Promise.all(
          userIds.map(async (uid) => {
            const { data: uRes } = await adminClient.auth.admin.getUserById(uid);
            if (uRes?.user?.email) {
              loginEmailByUserId.set(uid, uRes.user.email);
            }
          })
        );
      }

      const targetOrgIds = [chamberId, ...rawCabinets.map((c) => c.id)];
      const orgNameMap = new Map<string, string>([
        [chamberId, context.chamber.name],
        ...rawCabinets.map((c) => [c.id, c.name] as [string, string]),
      ]);

      const { data: memRows } = await adminClient
        .from("memberships")
        .select("id, organization_id, user_id, role, status")
        .in("organization_id", targetOrgIds)
        .in("role", ["councilor_advisor", "advisor"]);

      const memUserIds = Array.from(
        new Set((memRows ?? []).map((m: any) => m.user_id).filter(Boolean))
      );
      const profilesMap = new Map<string, { display_name: string | null; institutional_role: string | null }>();
      if (memUserIds.length > 0) {
        const { data: profRows } = await adminClient
          .from("profiles")
          .select("user_id, display_name, institutional_role")
          .in("user_id", memUserIds);
        for (const p of profRows ?? []) {
          profilesMap.set(p.user_id, p);
        }
        await Promise.all(
          memUserIds.map(async (uid) => {
            if (!loginEmailByUserId.has(uid)) {
              const { data: uRes } = await adminClient.auth.admin.getUserById(uid);
              if (uRes?.user?.email) loginEmailByUserId.set(uid, uRes.user.email);
            }
          })
        );
      }

      for (const m of memRows ?? []) {
        const prof = profilesMap.get(m.user_id);
        advisors.push({
          membership_id: m.id,
          organization_id: m.organization_id,
          organization_name: orgNameMap.get(m.organization_id) || "Câmara / Gabinete",
          user_id: m.user_id,
          display_name: prof?.display_name || "Assessor(a)",
          email: loginEmailByUserId.get(m.user_id) || "",
          role: m.role,
          role_title: prof?.institutional_role || "Assessor de Bancada",
          status: m.status,
        });
      }
    }
  }

  const sanitizedCouncilors: ChamberCouncilor[] = rawCouncilors.map((c) => {
    const canSeeCpfMask = Boolean(context.caller_can_manage_chamber) && c.hide_cpf_lgpd === false;
    return {
      ...c,
      cpf_masked: canSeeCpfMask ? c.cpf_masked ?? null : null,
      has_cpf_on_file: cpfPresenceSet.has(c.id),
      login_email:
        context.caller_can_manage_chamber && c.user_id
          ? loginEmailByUserId.get(c.user_id) ?? null
          : null,
    };
  });

  const activeLegId = context.legislature?.id;
  const totalSeats = context.legislature?.total_seats ?? 15;
  const occupiedSeats = new Set(
    rawCouncilors
      .filter((c) => (!activeLegId || c.legislature_id === activeLegId) && c.seat_number != null)
      .map((c) => Number(c.seat_number))
  );
  const freeSeats: number[] = [];
  for (let s = 1; s <= totalSeats; s++) {
    if (!occupiedSeats.has(s)) freeSeats.push(s);
  }

  return {
    success: true,
    context,
    legislatures: (legRes.data ?? []) as ChamberLegislature[],
    councilors: sanitizedCouncilors,
    freeSeats,
    mesaTerms: (mesaRes.data ?? []) as ChamberMesaTerm[],
    linkedCabinets: rawCabinets.map((cab) => {
      const portal = portalByOrgId.get(cab.id);
      return {
        ...cab,
        portal_slug: portal?.portal_slug ?? cab.slug,
        portal_enabled: portal?.portal_enabled ?? false,
      };
    }),
    advisors,
  };
}

export async function registerChamberCouncilorAction(
  organizationId: string,
  rawInput: {
    legislatureId?: string;
    fullName: string;
    parliamentaryName: string;
    party?: string | null;
    seatNumber?: number | null;
    birthDate?: string | null;
    joinedOn?: string | null;
    mandateStatus?: ChamberMandateStatus;
    isVotingActive?: boolean;
    replacedCouncilorId?: string | null;
    statusReason?: string | null;
    avatarUrl?: string | null;
    registrationNumber?: string | null;
    cpf?: string | null;
    hideCpfLgpd?: boolean;
    phone?: string | null;
    institutionalEmail?: string | null;
    officeRoom?: string | null;
    bio?: string | null;
    socialLinks?: Record<string, string> | null;
    email?: string | null;
    password?: string | null;
    cabinetMode?: "none" | "link_existing" | "create_new";
    cabinetOrganizationId?: string | null;
    newCabinetName?: string | null;
    newCabinetSlug?: string | null;
    newCabinetPlanKey?: "basic" | "pro" | "premium";
    newCabinetPortalEnabled?: boolean;
  }
) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false, error: "Organização inválida." };
  }

  const parsed = councilorRegistrationSchema.safeParse(rawInput);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return { success: false, error: firstIssue?.message || "Dados do vereador inválidos." };
  }
  const input = parsed.data;

  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  if (!actorUser) {
    return { success: false, error: "Usuário não autenticado." };
  }

  const { data: ctxData, error: ctxErr } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (ctxErr || !ctx?.authorized || !ctx.has_chamber || !ctx.chamber?.id) {
    return { success: false, error: ctxErr?.message || "Câmara Municipal não vinculada." };
  }
  if (!ctx.caller_can_manage_chamber) {
    return {
      success: false,
      error: "Apenas a Presidência ativa ou Secretaria Legislativa autorizada pode cadastrar vereadores na Câmara.",
    };
  }

  const chamberId = ctx.chamber.id;
  const adminClient = getAdminSupabase();
  if (!adminClient) {
    return { success: false, error: "Service role indisponível para vincular credenciais de vereador." };
  }

  const targetLegislatureId = input.legislatureId || ctx.legislature?.id;
  if (!targetLegislatureId) {
    return { success: false, error: "Nenhuma legislatura ativa encontrada para esta Câmara." };
  }

  // Pré-validação amigável de cadeira ocupada
  if (input.seatNumber) {
    const { data: seatHolder } = await adminClient
      .from("chamber_councilors")
      .select("id, parliamentary_name")
      .eq("legislature_id", targetLegislatureId)
      .eq("seat_number", input.seatNumber)
      .maybeSingle();
    if (seatHolder?.id) {
      return {
        success: false,
        error: `A cadeira #${String(input.seatNumber).padStart(2, "0")} já está ocupada por ${seatHolder.parliamentary_name}. Selecione uma cadeira livre.`,
      };
    }
  }

  // Pré-validação do gabinete a vincular/criar
  let resolvedCabinetId: string | null = null;
  if (input.cabinetMode === "link_existing" && input.cabinetOrganizationId) {
    const { data: cabCheck } = await adminClient
      .from("organizations")
      .select("id, parent_chamber_org_id")
      .eq("id", input.cabinetOrganizationId)
      .maybeSingle();
    if (!cabCheck || cabCheck.parent_chamber_org_id !== chamberId) {
      return { success: false, error: "O gabinete selecionado não pertence a esta Câmara Municipal." };
    }
    resolvedCabinetId = cabCheck.id;
  }

  let newCabSlug = "";
  let newCabName = "";
  if (input.cabinetMode === "create_new") {
    newCabName = (input.newCabinetName?.trim() || `Gabinete ${input.parliamentaryName}`).slice(0, 160);
    newCabSlug = normalizeCabinetSlug(input.newCabinetSlug?.trim() || `gabinete-${input.parliamentaryName}`);
    if (newCabSlug.length < 3) {
      return { success: false, error: "Informe um slug válido (mínimo 3 caracteres) para o novo gabinete." };
    }
    const { data: slugClash } = await adminClient
      .from("organizations")
      .select("id")
      .eq("slug", newCabSlug)
      .maybeSingle();
    if (slugClash?.id) {
      return {
        success: false,
        error: `Já existe uma organização/gabinete com o slug "${newCabSlug}". Informe outro identificador URL.`,
      };
    }
  }

  if (input.password && input.password.trim().length > 0) {
    const pwSec = await assertPasswordSecurity(input.password.trim());
    if (!pwSec.ok) {
      return { success: false, error: pwSec.error || "Senha inicial rejeitada por política de segurança." };
    }
  }

  // Rastreamento para rollback completo caso qualquer etapa falhe
  let createdAuthUserId: string | null = null;
  let createdCabinetOrgId: string | null = null;
  let createdTenantId: string | null = null;
  let createdCouncilorId: string | null = null;

  const rollback = async () => {
    if (createdCouncilorId) {
      await adminClient.from("chamber_councilors").delete().eq("id", createdCouncilorId);
    }
    if (createdTenantId) {
      await cpAdminQuery(adminClient, "tenant_module_entitlements", (t) => t.delete().eq("tenant_id", createdTenantId));
      await cpAdminQuery(adminClient, "tenant_subscriptions", (t) => t.delete().eq("tenant_id", createdTenantId));
      await cpAdminQuery(adminClient, "platform_tenants", (t) => t.delete().eq("id", createdTenantId));
    }
    if (createdCabinetOrgId) {
      await adminClient.from("parliamentary_profiles").delete().eq("organization_id", createdCabinetOrgId);
      await adminClient.from("demand_categories").delete().eq("organization_id", createdCabinetOrgId);
      await adminClient.from("memberships").delete().eq("organization_id", createdCabinetOrgId);
      await adminClient.from("workspaces").delete().eq("organization_id", createdCabinetOrgId);
      await adminClient.from("organizations").delete().eq("id", createdCabinetOrgId);
    }
    if (createdAuthUserId) {
      await adminClient.from("memberships").delete().eq("user_id", createdAuthUserId);
      await adminClient.from("profiles").delete().eq("user_id", createdAuthUserId);
      await adminClient.auth.admin.deleteUser(createdAuthUserId).catch(() => {});
    }
  };

  try {
    // 1. Resolver ou criar usuário Auth (busca O(1) por RPC, sem listUsers)
    let resolvedUserId: string | null = null;
    const cleanEmail = input.email?.trim().toLowerCase() || "";
    const loginActive = Boolean(input.password && input.password.trim().length >= 8);

    if (cleanEmail) {
      const existingUserId = await findAuthUserIdByEmail(adminClient, cleanEmail);
      if (existingUserId) {
        resolvedUserId = existingUserId;
        if (loginActive) {
          await adminClient.auth.admin.updateUserById(existingUserId, {
            password: input.password!.trim(),
            email_confirm: true,
          });
        }
      } else if (loginActive) {
        const created = await adminClient.auth.admin.createUser({
          email: cleanEmail,
          password: input.password!.trim(),
          email_confirm: true,
          user_metadata: {
            display_name: input.parliamentaryName,
            institutional_role: "Vereador (2025–2028)",
            party: input.party?.trim() || null,
          },
        });
        if (created.error || !created.data?.user?.id) {
          return {
            success: false,
            error: created.error?.message || "Não foi possível criar login do vereador.",
          };
        }
        resolvedUserId = created.data.user.id;
        createdAuthUserId = resolvedUserId;
      } else {
        const invited = await adminClient.auth.admin.inviteUserByEmail(cleanEmail, {
          data: {
            display_name: input.parliamentaryName,
            institutional_role: "Vereador (2025–2028)",
          },
        });
        if (invited.error || !invited.data?.user?.id) {
          return {
            success: false,
            error: invited.error?.message || "Não foi possível enviar convite ao vereador.",
          };
        }
        resolvedUserId = invited.data.user.id;
        createdAuthUserId = resolvedUserId;
      }

      if (resolvedUserId) {
        await adminClient.from("profiles").upsert({
          user_id: resolvedUserId,
          display_name: `${input.fullName} (${input.parliamentaryName})`,
          institutional_role: "Vereador (2025–2028)",
          phone: input.phone?.trim() || null,
          avatar_path: input.avatarUrl?.trim() || null,
          updated_at: new Date().toISOString(),
        });

        const { data: existingChamberMem } = await adminClient
          .from("memberships")
          .select("id, role, status")
          .eq("organization_id", chamberId)
          .eq("user_id", resolvedUserId)
          .maybeSingle();

        const preserveHigherRole =
          existingChamberMem?.role === "president" ||
          existingChamberMem?.role === "parliamentarian" ||
          existingChamberMem?.role === "owner";

        const nextChamberStatus =
          loginActive || existingChamberMem?.status === "active" ? "active" : "invited";

        await adminClient.from("memberships").upsert(
          {
            organization_id: chamberId,
            user_id: resolvedUserId,
            role: preserveHigherRole ? existingChamberMem!.role : "councilor",
            status: nextChamberStatus,
            joined_at: nextChamberStatus === "active" ? new Date().toISOString() : null,
          },
          { onConflict: "organization_id,user_id" }
        );
      }
    }

    // 2. Provisionar Gabinete Individual sincronizado com o Painel Master, se escolhido
    if (input.cabinetMode === "create_new") {
      const { data: chamberInfo } = await adminClient
        .from("organizations")
        .select("id, name, municipality, state, platform_tenant_id")
        .eq("id", chamberId)
        .single();

      const newTenantId = randomUUID();
      const { data: orgCreated, error: orgErr } = await adminClient
        .from("organizations")
        .insert({
          platform_tenant_id: newTenantId,
          parent_chamber_org_id: chamberId,
          name: newCabName,
          slug: newCabSlug,
          kind: "individual",
          status: "active",
          municipality: chamberInfo?.municipality || null,
          state: chamberInfo?.state || null,
          parliamentarian_name: input.parliamentaryName,
          avatar_url: input.avatarUrl?.trim() || null,
        })
        .select("id")
        .single();

      if (orgErr || !orgCreated?.id) {
        await rollback();
        return { success: false, error: mapCouncilorDbError(orgErr?.message) };
      }
      createdCabinetOrgId = orgCreated.id;
      resolvedCabinetId = orgCreated.id;

      // Workspace + Categorias + Portal Público
      const { data: wsCreated } = await adminClient
        .from("workspaces")
        .insert({
          organization_id: orgCreated.id,
          name: "Gabinete Principal",
          kind: "cabinet",
          status: "active",
        })
        .select("id")
        .maybeSingle();

      await adminClient.from("demand_categories").insert(
        DEFAULT_DEMAND_CATEGORIES.map((cat) => ({
          organization_id: orgCreated.id,
          ...cat,
        }))
      );

      await adminClient.from("parliamentary_profiles").insert({
        organization_id: orgCreated.id,
        default_workspace_id: wsCreated?.id ?? null,
        portal_slug: newCabSlug,
        cabinet_name: newCabName,
        jurisdiction: "municipal",
        institution_type: "city_council",
        parliamentary_role: "vereador",
        legislator_name: input.parliamentaryName,
        full_name: input.fullName,
        party: input.party?.trim() || null,
        state: chamberInfo?.state || "MG",
        municipality: chamberInfo?.municipality || "Município",
        chamber_name: chamberInfo?.name || ctx.chamber.name,
        avatar_url: input.avatarUrl?.trim() || null,
        biography: input.bio?.trim() || null,
        office_phone: input.phone?.trim() || null,
        instagram_url: input.socialLinks?.instagram?.trim() || null,
        facebook_url: input.socialLinks?.facebook?.trim() || null,
        website_url: input.socialLinks?.website?.trim() || null,
        portal_enabled: input.newCabinetPortalEnabled,
        portal_cta_label: `Enviar solicitação para ${input.parliamentaryName}`,
        neighborhood_placeholder: `Bairro / Comunidade · ${chamberInfo?.municipality || "Município"}`,
        status: "active",
      });

      // Sincroniza no Control Plane do Master (created_by/updated_by referencia control_plane.platform_admins.id, nullable)
      const actorAdminRes = await cpAdminQuery<{ id: string }>(adminClient, "platform_admins", (t) =>
        t.select("id").eq("auth_user_id", actorUser.id).eq("status", "active").maybeSingle()
      );
      const actorPlatformAdminId = actorAdminRes.data?.id ?? null;

      const tenantRes = await cpAdminQuery<any>(adminClient, "platform_tenants", (t) =>
        t
          .insert({
            id: newTenantId,
            name: newCabName,
            slug: newCabSlug,
            customer_type: "individual_cabinet",
            status: "active",
            lifecycle_state: "ready",
            legal_name: newCabName,
            external_runtime_org_id: orgCreated.id,
            parent_chamber_tenant_id: chamberInfo?.platform_tenant_id ?? null,
            runtime_project_ref:
              process.env.NEXT_PUBLIC_SUPABASE_URL?.match(/https:\/\/([^.]+)/)?.[1] || "supabase-runtime",
            created_by: actorPlatformAdminId,
          })
          .select("id")
          .single()
      );

      if (tenantRes.error || !tenantRes.data?.id) {
        await rollback();
        return {
          success: false,
          error: mapCouncilorDbError(tenantRes.error?.message || "Erro ao sincronizar gabinete no Painel Master."),
        };
      }
      createdTenantId = newTenantId;

      const planRes = await cpAdminQuery<any>(adminClient, "platform_plans", (t) =>
        t.select("id").eq("plan_key", input.newCabinetPlanKey).maybeSingle()
      );
      if (planRes.data?.id) {
        await cpAdminQuery(adminClient, "tenant_subscriptions", (t) =>
          t.insert({
            tenant_id: newTenantId,
            plan_id: planRes.data.id,
            status: "active",
            starts_at: new Date().toISOString(),
          })
        );
      }

      const modulesRes = await cpAdminQuery<any[]>(adminClient, "platform_modules", (t) =>
        t.select("id, status")
      );
      let enabledIds = new Set<string>();
      let hasMatrix = false;
      if (planRes.data?.id) {
        const pmRes = await cpAdminQuery<any[]>(adminClient, "platform_plan_modules", (t) =>
          t.select("module_id, default_enabled").eq("plan_id", planRes.data.id)
        );
        if ((pmRes.data ?? []).length > 0) {
          hasMatrix = true;
          enabledIds = new Set(
            (pmRes.data ?? [])
              .filter((row: any) => row.default_enabled === true)
              .map((row: any) => row.module_id)
          );
        }
      }
      if ((modulesRes.data ?? []).length > 0) {
        await cpAdminQuery(adminClient, "tenant_module_entitlements", (t) =>
          t.upsert(
            (modulesRes.data ?? []).map((m: any) => ({
              tenant_id: newTenantId,
              module_id: m.id,
              status:
                !hasMatrix || (m.status === "active" && enabledIds.has(m.id))
                  ? "enabled"
                  : "disabled",
              version: 1,
              updated_by: actorPlatformAdminId,
            })),
            { onConflict: "tenant_id,module_id" }
          )
        );
      }

      if (resolvedUserId) {
        await adminClient.from("memberships").upsert(
          {
            organization_id: orgCreated.id,
            user_id: resolvedUserId,
            role: "parliamentarian",
            status: loginActive ? "active" : "invited",
            joined_at: new Date().toISOString(),
          },
          { onConflict: "organization_id,user_id" }
        );
      }
    } else if (resolvedCabinetId && resolvedUserId) {
      const { data: existingCabMem } = await adminClient
        .from("memberships")
        .select("status")
        .eq("organization_id", resolvedCabinetId)
        .eq("user_id", resolvedUserId)
        .maybeSingle();
      const nextCabStatus =
        loginActive || existingCabMem?.status === "active" ? "active" : "invited";
      await adminClient.from("memberships").upsert(
        {
          organization_id: resolvedCabinetId,
          user_id: resolvedUserId,
          role: "parliamentarian",
          status: nextCabStatus,
          joined_at: nextCabStatus === "active" ? new Date().toISOString() : null,
        },
        { onConflict: "organization_id,user_id" }
      );
    }

    // 3. Registrar vereador na Câmara Municipal + Cofre LGPD (se CPF informado)
    const cpfDigits = input.cpf || "";
    const cpfMasked = cpfDigits ? maskCpfLgpd(cpfDigits) : null;

    const { data: inserted, error: insErr } = await adminClient
      .from("chamber_councilors")
      .insert({
        chamber_organization_id: chamberId,
        legislature_id: targetLegislatureId,
        cabinet_organization_id: resolvedCabinetId,
        user_id: resolvedUserId,
        seat_number: input.seatNumber ?? null,
        full_name: input.fullName,
        parliamentary_name: input.parliamentaryName,
        party: input.party?.trim() || null,
        birth_date: input.birthDate || null,
        mandate_status: input.mandateStatus,
        is_voting_active: input.isVotingActive,
        joined_on: input.joinedOn || ctx.legislature?.starts_on || "2025-01-01",
        replaced_councilor_id: input.replacedCouncilorId || null,
        status_reason: input.statusReason?.trim() || null,
        avatar_url: input.avatarUrl?.trim() || null,
        registration_number: input.registrationNumber?.trim() || null,
        cpf_masked: cpfMasked,
        hide_cpf_lgpd: input.hideCpfLgpd,
        phone: input.phone?.trim() || null,
        institutional_email: input.institutionalEmail?.trim().toLowerCase() || null,
        office_room: input.officeRoom?.trim() || null,
        bio: input.bio?.trim() || null,
        social_links: input.socialLinks || {},
      })
      .select("*")
      .single();

    if (insErr || !inserted?.id) {
      await rollback();
      return { success: false, error: mapCouncilorDbError(insErr?.message) };
    }
    createdCouncilorId = inserted.id;

    if (cpfDigits) {
      const secret = getCpfCryptoSecret();
      const [cpfHash, cpfEncrypted] = await Promise.all([
        hashCpfWithSecret(cpfDigits, secret),
        encryptCpfWithSecret(cpfDigits, secret),
      ]);
      const { error: cpfErr } = await adminClient
        .from("chamber_councilor_sensitive_docs")
        .upsert({
          councilor_id: inserted.id,
          chamber_organization_id: chamberId,
          cpf_hash: cpfHash,
          cpf_encrypted: cpfEncrypted,
          updated_by: actorUser.id,
          updated_at: new Date().toISOString(),
        });
      if (cpfErr) {
        await rollback();
        return { success: false, error: mapCouncilorDbError(cpfErr.message) };
      }
    }

    revalidatePath("/legislativo/vereadores");
    revalidatePath("/legislativo");
    revalidatePath("/legislativo/plenario");
    return {
      success: true,
      data: {
        ...(inserted as ChamberCouncilor),
        cpf_masked: input.hideCpfLgpd ? null : cpfMasked,
        has_cpf_on_file: Boolean(cpfDigits),
      },
      provisionedCabinetId: createdCabinetOrgId,
    };
  } catch (err: any) {
    await rollback();
    return { success: false, error: err?.message || "Erro inesperado ao cadastrar vereador." };
  }
}

export async function updateChamberCouncilorAction(
  organizationId: string,
  councilorId: string,
  rawInput: {
    fullName?: string;
    parliamentaryName?: string;
    seatNumber?: number | null;
    party?: string | null;
    birthDate?: string | null;
    endedOn?: string | null;
    mandateStatus?: ChamberMandateStatus;
    isVotingActive?: boolean;
    replacedCouncilorId?: string | null;
    statusReason?: string | null;
    avatarUrl?: string | null;
    registrationNumber?: string | null;
    cpf?: string | null;
    hideCpfLgpd?: boolean;
    phone?: string | null;
    institutionalEmail?: string | null;
    officeRoom?: string | null;
    bio?: string | null;
    socialLinks?: Record<string, string> | null;
    newPassword?: string | null;
    loginEmail?: string | null;
    cabinetOrganizationId?: string | null;
  }
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(councilorId)) {
    return { success: false, error: "Identificador inválido." };
  }

  const parsed = councilorUpdateSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Dados de atualização inválidos." };
  }
  const input = parsed.data;

  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  if (!actorUser) return { success: false, error: "Usuário não autenticado." };

  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Permissão insuficiente na Câmara Municipal." };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) {
    return { success: false, error: "Service role indisponível." };
  }

  if (input.newPassword && input.newPassword.trim().length > 0) {
    const pwSec = await assertPasswordSecurity(input.newPassword.trim());
    if (!pwSec.ok) {
      return { success: false, error: pwSec.error || "Nova senha rejeitada por política de segurança." };
    }
  }

  const { data: current } = await adminClient
    .from("chamber_councilors")
    .select("*")
    .eq("id", councilorId)
    .eq("chamber_organization_id", ctx.chamber.id)
    .maybeSingle();

  if (!current) {
    return { success: false, error: "Vereador não localizado nesta Câmara Municipal." };
  }

  // Checar conflito de cadeira
  if (input.seatNumber !== undefined && input.seatNumber !== null && input.seatNumber !== current.seat_number) {
    const { data: clash } = await adminClient
      .from("chamber_councilors")
      .select("id, parliamentary_name")
      .eq("legislature_id", current.legislature_id)
      .eq("seat_number", input.seatNumber)
      .is("deleted_at", null)
      .neq("id", councilorId)
      .maybeSingle();
    if (clash?.id) {
      return {
        success: false,
        error: `A cadeira #${String(input.seatNumber).padStart(2, "0")} já está ocupada por ${clash.parliamentary_name}.`,
      };
    }
  }

  const updatePayload: Record<string, any> = {
    updated_by: actorUser.id,
  };
  if (input.fullName !== undefined) updatePayload.full_name = input.fullName;
  if (input.parliamentaryName !== undefined) updatePayload.parliamentary_name = input.parliamentaryName;
  if (input.seatNumber !== undefined) updatePayload.seat_number = input.seatNumber;
  if (input.party !== undefined) updatePayload.party = input.party?.trim() || null;
  if (input.birthDate !== undefined) updatePayload.birth_date = input.birthDate || null;
  if (input.endedOn !== undefined) updatePayload.ended_on = input.endedOn || null;
  if (input.mandateStatus !== undefined) updatePayload.mandate_status = input.mandateStatus;
  if (input.isVotingActive !== undefined) updatePayload.is_voting_active = input.isVotingActive;
  if (input.replacedCouncilorId !== undefined) updatePayload.replaced_councilor_id = input.replacedCouncilorId || null;
  if (input.statusReason !== undefined) updatePayload.status_reason = input.statusReason?.trim() || null;
  if (input.avatarUrl !== undefined) updatePayload.avatar_url = input.avatarUrl?.trim() || null;
  if (input.registrationNumber !== undefined) updatePayload.registration_number = input.registrationNumber?.trim() || null;
  if (input.hideCpfLgpd !== undefined) updatePayload.hide_cpf_lgpd = input.hideCpfLgpd;
  if (input.phone !== undefined) updatePayload.phone = input.phone?.trim() || null;
  if (input.institutionalEmail !== undefined) {
    updatePayload.institutional_email = input.institutionalEmail?.trim().toLowerCase() || null;
  }
  if (input.officeRoom !== undefined) updatePayload.office_room = input.officeRoom?.trim() || null;
  if (input.bio !== undefined) updatePayload.bio = input.bio?.trim() || null;
  if (input.socialLinks !== undefined) updatePayload.social_links = input.socialLinks || {};

  // Vinculação opcional de gabinete existente após o cadastro
  let resolvedCabinetOrgId = current.cabinet_organization_id as string | null;
  if (input.cabinetOrganizationId !== undefined) {
    if (input.cabinetOrganizationId === null) {
      resolvedCabinetOrgId = null;
      updatePayload.cabinet_organization_id = null;
    } else {
      const { data: childCab } = await adminClient
        .from("organizations")
        .select("id")
        .eq("id", input.cabinetOrganizationId)
        .eq("parent_chamber_org_id", ctx.chamber.id)
        .maybeSingle();
      if (!childCab?.id) {
        return { success: false, error: "O gabinete selecionado não pertence a esta Câmara Municipal." };
      }
      resolvedCabinetOrgId = childCab.id;
      updatePayload.cabinet_organization_id = childCab.id;
    }
  }

  // Vinculação opcional de login/e-mail para vereador cadastrado sem usuário Auth
  let resolvedUserId = current.user_id as string | null;
  const cleanLoginEmail = input.loginEmail?.trim().toLowerCase() || "";
  if (cleanLoginEmail) {
    const existingAuthId = await findAuthUserIdByEmail(adminClient, cleanLoginEmail);
    const hasPw = Boolean(input.newPassword && input.newPassword.trim().length >= 8);
    if (existingAuthId) {
      resolvedUserId = existingAuthId;
      if (hasPw) {
        await adminClient.auth.admin.updateUserById(existingAuthId, {
          password: input.newPassword!.trim(),
          email_confirm: true,
        });
      }
    } else if (hasPw) {
      const created = await adminClient.auth.admin.createUser({
        email: cleanLoginEmail,
        password: input.newPassword!.trim(),
        email_confirm: true,
        user_metadata: {
          display_name: input.parliamentaryName ?? current.parliamentary_name,
          institutional_role: "Vereador",
        },
      });
      if (created.error || !created.data?.user?.id) {
        return { success: false, error: created.error?.message || "Erro ao criar login do vereador." };
      }
      resolvedUserId = created.data.user.id;
    } else {
      const invited = await adminClient.auth.admin.inviteUserByEmail(cleanLoginEmail, {
        data: {
          display_name: input.parliamentaryName ?? current.parliamentary_name,
          institutional_role: "Vereador",
        },
      });
      if (invited.error || !invited.data?.user?.id) {
        return { success: false, error: invited.error?.message || "Erro ao convidar vereador." };
      }
      resolvedUserId = invited.data.user.id;
    }
    updatePayload.user_id = resolvedUserId;
    if (!current.institutional_email && input.institutionalEmail === undefined) {
      updatePayload.institutional_email = cleanLoginEmail;
    }
  }

  if (resolvedUserId && cleanLoginEmail) {
    const { data: existingChamberMem } = await adminClient
      .from("memberships")
      .select("id, role, status")
      .eq("organization_id", ctx.chamber.id)
      .eq("user_id", resolvedUserId)
      .maybeSingle();
    const hasPw = Boolean(input.newPassword && input.newPassword.trim().length >= 8);
    const nextStatus =
      hasPw || existingChamberMem?.status === "active" ? "active" : "invited";
    const keepHigher =
      existingChamberMem?.role === "president" ||
      existingChamberMem?.role === "parliamentarian" ||
      existingChamberMem?.role === "owner";

    await adminClient.from("memberships").upsert(
      {
        organization_id: ctx.chamber.id,
        user_id: resolvedUserId,
        role: keepHigher ? existingChamberMem!.role : "councilor",
        status: nextStatus,
        joined_at: nextStatus === "active" ? new Date().toISOString() : null,
      },
      { onConflict: "organization_id,user_id" }
    );
  }

  if (resolvedUserId && resolvedCabinetOrgId) {
    const { data: existingCabMem } = await adminClient
      .from("memberships")
      .select("status")
      .eq("organization_id", resolvedCabinetOrgId)
      .eq("user_id", resolvedUserId)
      .maybeSingle();
    const hasPw = Boolean(input.newPassword && input.newPassword.trim().length >= 8);
    const nextCabStatus =
      hasPw || existingCabMem?.status === "active" ? "active" : "invited";
    await adminClient.from("memberships").upsert(
      {
        organization_id: resolvedCabinetOrgId,
        user_id: resolvedUserId,
        role: "parliamentarian",
        status: nextCabStatus,
        joined_at: nextCabStatus === "active" ? new Date().toISOString() : null,
      },
      { onConflict: "organization_id,user_id" }
    );
  }

  if (input.cpf) {
    updatePayload.cpf_masked = maskCpfLgpd(input.cpf);
    const secret = getCpfCryptoSecret();
    const [cpfHash, cpfEncrypted] = await Promise.all([
      hashCpfWithSecret(input.cpf, secret),
      encryptCpfWithSecret(input.cpf, secret),
    ]);
    const { error: docErr } = await adminClient
      .from("chamber_councilor_sensitive_docs")
      .upsert({
        councilor_id: councilorId,
        chamber_organization_id: ctx.chamber.id,
        cpf_hash: cpfHash,
        cpf_encrypted: cpfEncrypted,
        updated_by: actorUser.id,
        updated_at: new Date().toISOString(),
      });
    if (docErr) {
      return { success: false, error: mapCouncilorDbError(docErr.message) };
    }
  }

  const { error } = await adminClient
    .from("chamber_councilors")
    .update(updatePayload)
    .eq("id", councilorId)
    .eq("chamber_organization_id", ctx.chamber.id);

  if (error) return { success: false, error: mapCouncilorDbError(error.message) };

  // Redefinir senha opcional se informada
  if (input.newPassword && input.newPassword.length >= 8 && current.user_id) {
    await adminClient.auth.admin.updateUserById(current.user_id, {
      password: input.newPassword,
      email_confirm: true,
    });
  }

  // Sincroniza alterações de volta com Perfil / Organização / Portal Público
  const nextFull = input.fullName ?? current.full_name;
  const nextParl = input.parliamentaryName ?? current.parliamentary_name;
  const nextParty = input.party !== undefined ? input.party?.trim() || null : current.party;
  const nextAvatar = input.avatarUrl !== undefined ? input.avatarUrl?.trim() || null : current.avatar_url;
  const nextBio = input.bio !== undefined ? input.bio?.trim() || null : current.bio;
  const nextPhone = input.phone !== undefined ? input.phone?.trim() || null : current.phone;

  if (current.user_id) {
    await adminClient
      .from("profiles")
      .update({
        display_name: `${nextFull} (${nextParl})`,
        ...(nextAvatar ? { avatar_path: nextAvatar } : {}),
        ...(nextPhone ? { phone: nextPhone } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", current.user_id);
  }

  if (current.cabinet_organization_id) {
    await Promise.all([
      adminClient
        .from("organizations")
        .update({
          parliamentarian_name: nextParl,
          ...(nextAvatar !== undefined ? { avatar_url: nextAvatar } : {}),
        })
        .eq("id", current.cabinet_organization_id),
      adminClient
        .from("parliamentary_profiles")
        .update({
          legislator_name: nextParl,
          full_name: nextFull,
          party: nextParty,
          ...(nextAvatar !== undefined ? { avatar_url: nextAvatar } : {}),
          ...(nextBio !== undefined ? { biography: nextBio } : {}),
          ...(nextPhone !== undefined ? { office_phone: nextPhone } : {}),
        })
        .eq("organization_id", current.cabinet_organization_id),
    ]);
  }

  await recordLegislativeHistory(adminClient, {
    chamberOrganizationId: ctx.chamber.id,
    organizationId,
    entityType: "councilor",
    entityId: councilorId,
    entityLabel: nextParl,
    action: "updated",
    summary: `Cadastro do vereador ${nextParl} atualizado.`,
    beforeSnapshot: {
      parliamentary_name: current.parliamentary_name,
      seat_number: current.seat_number,
      party: current.party,
      mandate_status: current.mandate_status,
    },
    afterSnapshot: {
      parliamentary_name: nextParl,
      seat_number: input.seatNumber ?? current.seat_number,
      party: nextParty,
      mandate_status: input.mandateStatus ?? current.mandate_status,
    },
    actorUserId: actorUser.id,
  });

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/plenario");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function revealCouncilorCpfAction(
  organizationId: string,
  councilorId: string
): Promise<{ success: boolean; cpf?: string; error?: string }> {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(councilorId)) {
    return { success: false, error: "Identificador inválido." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (
    !ctx?.authorized ||
    !ctx.chamber?.id ||
    (!ctx.caller_can_manage_chamber && !ctx.caller_is_active_president)
  ) {
    return {
      success: false,
      error: "Acesso LGPD restrito: apenas Presidência, Secretaria Legislativa ou Master podem visualizar o CPF.",
    };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) {
    return { success: false, error: "Service role indisponível." };
  }

  const { data: docRow } = await adminClient
    .from("chamber_councilor_sensitive_docs")
    .select("cpf_encrypted")
    .eq("councilor_id", councilorId)
    .eq("chamber_organization_id", ctx.chamber.id)
    .maybeSingle();

  if (!docRow?.cpf_encrypted) {
    return { success: false, error: "Este vereador não possui CPF cadastrado no cofre LGPD." };
  }

  const plainDigits = await decryptCpfWithSecret(docRow.cpf_encrypted, getCpfCryptoSecret());
  if (!plainDigits) {
    return { success: false, error: "Não foi possível decifrar o CPF com a chave atual do cofre." };
  }

  // Registra acesso auditável (LGPD)
  await cpAdminQuery(adminClient, "platform_audit_events", (t) =>
    t.insert({
      action: "chamber.councilor.cpf_revealed",
      resource_type: "chamber_councilors",
      resource_id: councilorId,
      result: "success",
      metadata: {
        chamber_organization_id: ctx.chamber!.id,
        revealed_by_user_id: user.id,
      },
    })
  ).catch(() => {});

  return { success: true, cpf: formatCpf(plainDigits) };
}

export async function assignCouncilorAdvisorAction(
  organizationId: string,
  input: {
    targetOrganizationId: string;
    fullName: string;
    email: string;
    roleTitle?: string;
    phone?: string;
    password?: string;
  }
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(input.targetOrganizationId)) {
    return { success: false, error: "Organização inválida." };
  }
  const cleanName = input.fullName.trim();
  const cleanEmail = input.email.trim().toLowerCase();
  if (cleanName.length < 2 || !EMAIL_REGEX.test(cleanEmail)) {
    return { success: false, error: "Informe o nome e um e-mail válido para o assessor." };
  }

  const supabase = await createClient();
  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Sem permissão para vincular assessores na Câmara." };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) return { success: false, error: "Service role indisponível." };

  const chamberId = ctx.chamber.id;
  if (input.targetOrganizationId !== chamberId) {
    const { data: childOrg } = await adminClient
      .from("organizations")
      .select("id")
      .eq("id", input.targetOrganizationId)
      .eq("parent_chamber_org_id", chamberId)
      .maybeSingle();
    if (!childOrg?.id) {
      return { success: false, error: "O gabinete destino não está vinculado a esta Câmara." };
    }
  }

  let targetUserId = await findAuthUserIdByEmail(adminClient, cleanEmail);
  const hasPass = Boolean(input.password && input.password.trim().length >= 8);
  const roleTitle = input.roleTitle?.trim() || "Assessor(a) de Bancada";

  if (hasPass) {
    const pwSec = await assertPasswordSecurity(input.password!.trim());
    if (!pwSec.ok) {
      return { success: false, error: pwSec.error || "Senha do assessor rejeitada por política de segurança." };
    }
  }

  if (!targetUserId) {
    if (hasPass) {
      const created = await adminClient.auth.admin.createUser({
        email: cleanEmail,
        password: input.password!.trim(),
        email_confirm: true,
        user_metadata: { display_name: cleanName, institutional_role: roleTitle },
      });
      if (created.error || !created.data?.user?.id) {
        return { success: false, error: created.error?.message || "Falha ao criar acesso do assessor." };
      }
      targetUserId = created.data.user.id;
    } else {
      const invited = await adminClient.auth.admin.inviteUserByEmail(cleanEmail, {
        data: { display_name: cleanName, institutional_role: roleTitle },
      });
      if (invited.error || !invited.data?.user?.id) {
        return { success: false, error: invited.error?.message || "Falha ao enviar convite ao assessor." };
      }
      targetUserId = invited.data.user.id;
    }
  } else if (hasPass) {
    await adminClient.auth.admin.updateUserById(targetUserId, {
      password: input.password!.trim(),
      email_confirm: true,
    });
  }

  await adminClient.from("profiles").upsert({
    user_id: targetUserId,
    display_name: cleanName,
    institutional_role: roleTitle,
    phone: input.phone?.trim() || null,
    updated_at: new Date().toISOString(),
  });

  const assignedRole =
    input.targetOrganizationId === chamberId ? "councilor_advisor" : "advisor";

  const { data: existingAdvMem } = await adminClient
    .from("memberships")
    .select("status")
    .eq("organization_id", input.targetOrganizationId)
    .eq("user_id", targetUserId)
    .maybeSingle();
  const nextAdvStatus = hasPass || existingAdvMem?.status === "active" ? "active" : "invited";

  const { error: memErr } = await adminClient.from("memberships").upsert(
    {
      organization_id: input.targetOrganizationId,
      user_id: targetUserId,
      role: assignedRole,
      status: nextAdvStatus,
      joined_at: nextAdvStatus === "active" ? new Date().toISOString() : null,
    },
    { onConflict: "organization_id,user_id" }
  );

  if (memErr) return { success: false, error: memErr.message };
  revalidatePath("/legislativo/vereadores");
  return { success: true };
}

export async function removeCouncilorAdvisorAction(organizationId: string, membershipId: string) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(membershipId)) {
    return { success: false, error: "Identificador inválido." };
  }
  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Permissão insuficiente na Câmara." };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) return { success: false, error: "Service role indisponível." };

  const { data: membershipRow } = await adminClient
    .from("memberships")
    .select("id, organization_id, user_id, role")
    .eq("id", membershipId)
    .maybeSingle();

  if (!membershipRow) {
    return { success: false, error: "Vínculo de assessor não encontrado." };
  }

  let belongsToChamber = membershipRow.organization_id === ctx.chamber.id;
  if (!belongsToChamber) {
    const { data: orgRow } = await adminClient
      .from("organizations")
      .select("id, parent_chamber_org_id")
      .eq("id", membershipRow.organization_id)
      .maybeSingle();
    belongsToChamber = orgRow?.parent_chamber_org_id === ctx.chamber.id;
  }

  if (!belongsToChamber) {
    return { success: false, error: "Vínculo não pertence a esta Câmara Municipal ou a seus gabinetes." };
  }

  const { error } = await adminClient
    .from("memberships")
    .delete()
    .eq("id", membershipId)
    .eq("organization_id", membershipRow.organization_id);
  if (error) return { success: false, error: error.message };

  await recordLegislativeHistory(adminClient, {
    chamberOrganizationId: ctx.chamber.id,
    organizationId: membershipRow.organization_id as string,
    entityType: "councilor",
    entityId: membershipId,
    entityLabel: `Assessor (${membershipRow.role})`,
    action: "hard_deleted",
    summary: "Vínculo de assessor parlamentar removido da Câmara/Gabinete.",
    beforeSnapshot: membershipRow,
    actorUserId: actorUser?.id ?? null,
  });

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function upsertChamberMesaTermAction(
  organizationId: string,
  input: {
    legislatureId: string;
    councilorId: string;
    biennium: string;
    mesaRole: ChamberMesaRole;
    startsOn: string;
    endsOn: string;
    status: ChamberMesaTermStatus;
    notes?: string;
  }
) {
  if (
    !UUID_REGEX.test(organizationId) ||
    !UUID_REGEX.test(input.legislatureId) ||
    !UUID_REGEX.test(input.councilorId)
  ) {
    return { success: false, error: "Identificadores inválidos para Mesa Diretora." };
  }

  const cleanPeriod = input.biennium?.trim();
  if (!cleanPeriod || !/^\d{4}(\s*[-/]\s*\d{4})?$/.test(cleanPeriod)) {
    return { success: false, error: "Período de mandato da Mesa inválido (use AAAA ou AAAA-AAAA)." };
  }

  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Apenas a Presidência/Secretaria autorizada pode editar a Mesa Diretora." };
  }

  const activeRoles = resolveChamberMesaRoles(ctx.governance_config);
  if (!activeRoles.some((r) => r.key === input.mesaRole)) {
    return {
      success: false,
      error: `O cargo "${getMesaRoleLabel(input.mesaRole, ctx.governance_config)}" está desativado na estrutura da Mesa Diretora desta Câmara.`,
    };
  }

  const allowReelection = Boolean(ctx.governance_config?.allow_mesa_reelection);
  if (!allowReelection) {
    const adminClient = getAdminSupabase() ?? supabase;
    const { data: existingTerms } = await adminClient
      .from("chamber_mesa_terms")
      .select("biennium, councilor_id, ends_on, status")
      .eq("legislature_id", input.legislatureId)
      .eq("mesa_role", input.mesaRole)
      .is("deleted_at", null)
      .neq("biennium", cleanPeriod)
      .in("status", ["active", "ended", "scheduled"])
      .order("ends_on", { ascending: false });

    const immediatePrev = (existingTerms ?? []).find((t: any) => t.ends_on < input.startsOn);
    if (immediatePrev && immediatePrev.councilor_id === input.councilorId) {
      return {
        success: false,
        error: `Bloqueio regimental (${ctx.governance_config?.ri_citation_label || "Regimento Interno"}): recondução imediata ao mesmo cargo desabilitada na configuração desta Câmara.`,
      };
    }
  }

  const adminClient = getAdminSupabase() ?? supabase;
  const { data, error } = await adminClient
    .from("chamber_mesa_terms")
    .upsert(
      {
        chamber_organization_id: ctx.chamber.id,
        legislature_id: input.legislatureId,
        councilor_id: input.councilorId,
        biennium: cleanPeriod,
        mesa_role: input.mesaRole,
        starts_on: input.startsOn,
        ends_on: input.endsOn,
        status: input.status,
        commands_full_structure: input.mesaRole === "presidente",
        notes: input.notes?.trim() || null,
        updated_by: actorUser?.id ?? null,
        deleted_at: null,
        deleted_by: null,
        delete_reason: null,
      },
      { onConflict: "legislature_id,biennium,mesa_role" }
    )
    .select("*")
    .single();

  if (error) return { success: false, error: error.message };

  await recordLegislativeHistory(adminClient, {
    chamberOrganizationId: ctx.chamber.id,
    organizationId,
    entityType: "mesa_term",
    entityId: String(data.id),
    entityLabel: `${getMesaRoleLabel(input.mesaRole, ctx.governance_config)} · ${cleanPeriod}`,
    action: "updated",
    summary: `Mandato da Mesa Diretora atualizado (${getMesaRoleLabel(input.mesaRole, ctx.governance_config)} — ${cleanPeriod}, status ${input.status}).`,
    afterSnapshot: { councilor_id: input.councilorId, status: input.status, starts_on: input.startsOn, ends_on: input.endsOn },
    actorUserId: actorUser?.id ?? null,
  });

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/plenario");
  revalidatePath("/legislativo/historico");
  return { success: true, data: data as ChamberMesaTerm };
}

export async function updateChamberGovernanceConfigAction(
  organizationId: string,
  input: {
    legislatureId?: string;
    legislatureName?: string;
    legislatureStartsOn?: string;
    legislatureEndsOn?: string;
    totalSeats?: number;
    mesaRolesConfig?: ChamberMesaRoleConfig[];
    mesaTermYears?: 1 | 2;
    allowMesaReelection?: boolean;
    lomCitationLabel?: string;
    riCitationLabel?: string;
    permanentCommissions?: string[];
    districtsRegions?: string[];
    deadlineRules?: ChamberDeadlineRuleConfig[];
  }
) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false, error: "Organização inválida." };
  }

  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Apenas a Presidência ou Administração da Câmara pode alterar esta estrutura." };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) {
    return { success: false, error: "Configuração indisponível (service role ausente)." };
  }

  const chamberId = ctx.chamber.id;
  if (
    input.totalSeats !== undefined ||
    input.legislatureName !== undefined ||
    input.legislatureStartsOn !== undefined ||
    input.legislatureEndsOn !== undefined
  ) {
    const targetLegId = input.legislatureId || ctx.legislature?.id;
    const seats = Number(input.totalSeats ?? ctx.legislature?.total_seats ?? 15);
    if (!Number.isInteger(seats) || seats < 5 || seats > 100) {
      return { success: false, error: "Total de cadeiras deve estar entre 5 e 100." };
    }

    if (targetLegId && UUID_REGEX.test(targetLegId)) {
      const { error: legErr } = await adminClient
        .from("chamber_legislatures")
        .update({
          ...(input.legislatureName?.trim() ? { name: input.legislatureName.trim() } : {}),
          ...(input.legislatureStartsOn ? { starts_on: input.legislatureStartsOn } : {}),
          ...(input.legislatureEndsOn ? { ends_on: input.legislatureEndsOn } : {}),
          total_seats: seats,
          updated_by: actorUser?.id ?? null,
        })
        .eq("id", targetLegId)
        .eq("chamber_organization_id", chamberId)
        .is("deleted_at", null);
      if (legErr) return { success: false, error: legErr.message };
    }
  }

  const sanitizedRoles: ChamberMesaRoleConfig[] | undefined = input.mesaRolesConfig
    ? input.mesaRolesConfig.map((r, idx) => ({
        key: r.key,
        label: (r.label || getMesaRoleLabel(r.key)).trim(),
        active: r.key === "presidente" ? true : Boolean(r.active),
        sort_order: Number(r.sort_order ?? idx + 1),
        ...(r.key === "presidente" ? { required: true } : {}),
      }))
    : undefined;

  if (sanitizedRoles && !sanitizedRoles.some((r) => r.key === "presidente" && r.active)) {
    return { success: false, error: "O cargo de Presidente da Câmara é obrigatório na Mesa Diretora." };
  }

  const currentCfg = ctx.governance_config;
  const payload = {
    organization_id: chamberId,
    jurisdiction_key: currentCfg?.jurisdiction_key || ctx.chamber.slug,
    mesa_roles_config:
      sanitizedRoles ?? currentCfg?.mesa_roles_config ?? resolveChamberMesaRoles(null),
    mesa_term_years: input.mesaTermYears ?? currentCfg?.mesa_term_years ?? 2,
    allow_mesa_reelection:
      input.allowMesaReelection ?? currentCfg?.allow_mesa_reelection ?? false,
    lom_citation_label:
      input.lomCitationLabel?.trim() || currentCfg?.lom_citation_label || "Lei Orgânica Municipal",
    ri_citation_label:
      input.riCitationLabel?.trim() || currentCfg?.ri_citation_label || "Regimento Interno da Câmara",
    permanent_commissions: input.permanentCommissions
      ? input.permanentCommissions.map((s) => s.trim()).filter(Boolean)
      : currentCfg?.permanent_commissions ?? [],
    districts_regions: input.districtsRegions
      ? input.districtsRegions.map((s) => s.trim()).filter(Boolean)
      : currentCfg?.districts_regions ?? [],
    deadline_rules: input.deadlineRules ?? currentCfg?.deadline_rules ?? [],
    fiscal_rcl_by_year: currentCfg?.fiscal_rcl_by_year ?? {},
    updated_by: actorUser?.id ?? null,
  };

  const { data: savedCfg, error: cfgErr } = await adminClient
    .from("chamber_governance_configs")
    .upsert(payload, { onConflict: "organization_id" })
    .select("*")
    .single();

  if (cfgErr) return { success: false, error: cfgErr.message };

  await recordLegislativeHistory(adminClient, {
    chamberOrganizationId: chamberId,
    organizationId,
    entityType: "governance_config",
    entityId: chamberId,
    entityLabel: ctx.chamber.name,
    action: "updated",
    summary: "Governança, Mesa Diretora configurável, comissões ou prazos regimentais da Câmara atualizados.",
    actorUserId: actorUser?.id ?? null,
  });

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/plenario");
  revalidatePath("/legislativo/emendas");
  revalidatePath("/legislativo/prazos");
  revalidatePath("/legislativo/modelos");
  revalidatePath("/legislativo/historico");
  revalidatePath("/ia");

  return { success: true, data: savedCfg as ChamberGovernanceConfig };
}

export async function softDeleteChamberCouncilorAction(
  organizationId: string,
  councilorId: string,
  reason?: string
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(councilorId)) {
    return { success: false, error: "Identificador inválido." };
  }
  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  if (!actorUser) return { success: false, error: "Usuário não autenticado." };

  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Permissão insuficiente na Câmara Municipal." };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) return { success: false, error: "Service role indisponível." };

  const { data: current } = await adminClient
    .from("chamber_councilors")
    .select("*")
    .eq("id", councilorId)
    .eq("chamber_organization_id", ctx.chamber.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (!current) return { success: false, error: "Vereador não localizado ou já arquivado." };

  const deleteReason = reason?.trim() || "Cadastro de vereador movido para Lixeira/Arquivo preservando histórico de votos.";
  const nowIso = new Date().toISOString();

  const { error } = await adminClient
    .from("chamber_councilors")
    .update({
      deleted_at: nowIso,
      deleted_by: actorUser.id,
      delete_reason: deleteReason,
      updated_by: actorUser.id,
      seat_number: null,
      is_voting_active: false,
      mandate_status: "extinto",
    })
    .eq("id", councilorId)
    .eq("chamber_organization_id", ctx.chamber.id);

  if (error) return { success: false, error: error.message };

  await recordLegislativeHistory(adminClient, {
    chamberOrganizationId: ctx.chamber.id,
    organizationId,
    entityType: "councilor",
    entityId: councilorId,
    entityLabel: String(current.parliamentary_name),
    action: "soft_deleted",
    summary: `Vereador "${current.parliamentary_name}" arquivado para Lixeira preservando quórum histórico e votos passados.`,
    reason: deleteReason,
    beforeSnapshot: {
      parliamentary_name: current.parliamentary_name,
      seat_number: current.seat_number,
      party: current.party,
      mandate_status: current.mandate_status,
    },
    actorUserId: actorUser.id,
  });

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/plenario");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function deleteOrArchiveMesaTermAction(
  organizationId: string,
  termId: string,
  mode: "interrupt" | "soft_delete",
  reason?: string
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(termId)) {
    return { success: false, error: "Identificador inválido." };
  }
  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  if (!actorUser) return { success: false, error: "Usuário não autenticado." };

  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Permissão insuficiente na Câmara Municipal." };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) return { success: false, error: "Service role indisponível." };

  const { data: current } = await adminClient
    .from("chamber_mesa_terms")
    .select("*")
    .eq("id", termId)
    .eq("chamber_organization_id", ctx.chamber.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (!current) return { success: false, error: "Mandato da Mesa não localizado." };

  const nowIso = new Date().toISOString();
  const cleanReason =
    reason?.trim() ||
    (mode === "interrupt" ? "Mandato na Mesa Diretora interrompido." : "Mandato da Mesa movido para Lixeira.");

  const { error } = await adminClient
    .from("chamber_mesa_terms")
    .update({
      status: "interrupted",
      updated_by: actorUser.id,
      ...(mode === "soft_delete"
        ? {
            deleted_at: nowIso,
            deleted_by: actorUser.id,
            delete_reason: cleanReason,
          }
        : {
            notes: current.notes ? `${current.notes} | Interrompido: ${cleanReason}` : cleanReason,
          }),
    })
    .eq("id", termId)
    .eq("chamber_organization_id", ctx.chamber.id);

  if (error) return { success: false, error: error.message };

  await recordLegislativeHistory(adminClient, {
    chamberOrganizationId: ctx.chamber.id,
    organizationId,
    entityType: "mesa_term",
    entityId: termId,
    entityLabel: `${getMesaRoleLabel(current.mesa_role as ChamberMesaRole, ctx.governance_config)} · ${current.biennium}`,
    action: mode === "soft_delete" ? "soft_deleted" : "status_changed",
    summary:
      mode === "soft_delete"
        ? `Mandato da Mesa Diretora movido para Lixeira (${current.biennium}).`
        : `Mandato da Mesa Diretora marcado como interrompido (${current.biennium}).`,
    reason: cleanReason,
    beforeSnapshot: { status: current.status, mesa_role: current.mesa_role, councilor_id: current.councilor_id },
    actorUserId: actorUser.id,
  });

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/plenario");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function createChamberLegislatureAction(
  organizationId: string,
  input: {
    name: string;
    startsOn: string;
    endsOn: string;
    totalSeats: number;
    isCurrent?: boolean;
  }
) {
  if (!UUID_REGEX.test(organizationId)) return { success: false, error: "Câmara inválida." };
  const cleanName = input.name?.trim();
  const seats = Number(input.totalSeats);
  if (!cleanName || cleanName.length < 3) return { success: false, error: "Informe o nome da legislatura." };
  if (!input.startsOn || !input.endsOn || input.endsOn < input.startsOn) {
    return { success: false, error: "Período inicial/final da legislatura inválido." };
  }
  if (!Number.isInteger(seats) || seats < 5 || seats > 100) {
    return { success: false, error: "Número de cadeiras deve estar entre 5 e 100." };
  }

  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  if (!actorUser) return { success: false, error: "Usuário não autenticado." };

  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Apenas a Presidência/Administração pode criar legislaturas." };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) return { success: false, error: "Service role indisponível." };

  if (input.isCurrent) {
    await adminClient
      .from("chamber_legislatures")
      .update({ status: "archived", updated_by: actorUser.id })
      .eq("chamber_organization_id", ctx.chamber.id)
      .eq("status", "active")
      .is("deleted_at", null);
  }

  const { data, error } = await adminClient
    .from("chamber_legislatures")
    .insert({
      chamber_organization_id: ctx.chamber.id,
      name: cleanName,
      starts_on: input.startsOn,
      ends_on: input.endsOn,
      total_seats: seats,
      status: input.isCurrent ? "active" : "planned",
      updated_by: actorUser.id,
    })
    .select("*")
    .single();

  if (error) return { success: false, error: error.message };

  await recordLegislativeHistory(adminClient, {
    chamberOrganizationId: ctx.chamber.id,
    organizationId,
    entityType: "legislature",
    entityId: String(data.id),
    entityLabel: cleanName,
    action: "created",
    summary: `Nova legislatura criada: ${cleanName} (${seats} cadeiras).`,
    afterSnapshot: data,
    actorUserId: actorUser.id,
  });

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/historico");
  return { success: true, data: data as ChamberLegislature };
}

export async function updateChamberLegislatureAction(
  organizationId: string,
  legislatureId: string,
  input: {
    name: string;
    startsOn: string;
    endsOn: string;
    totalSeats: number;
    isCurrent?: boolean;
  }
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(legislatureId)) {
    return { success: false, error: "Identificador inválido." };
  }
  const cleanName = input.name?.trim();
  const seats = Number(input.totalSeats);
  if (!cleanName || cleanName.length < 3) return { success: false, error: "Informe o nome da legislatura." };
  if (!input.startsOn || !input.endsOn || input.endsOn < input.startsOn) {
    return { success: false, error: "Período da legislatura inválido." };
  }
  if (!Number.isInteger(seats) || seats < 5 || seats > 100) {
    return { success: false, error: "Número de cadeiras deve estar entre 5 e 100." };
  }

  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  if (!actorUser) return { success: false, error: "Usuário não autenticado." };

  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Permissão insuficiente." };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) return { success: false, error: "Service role indisponível." };

  if (input.isCurrent) {
    await adminClient
      .from("chamber_legislatures")
      .update({ status: "archived", updated_by: actorUser.id })
      .eq("chamber_organization_id", ctx.chamber.id)
      .eq("status", "active")
      .neq("id", legislatureId)
      .is("deleted_at", null);
  }

  const { data, error } = await adminClient
    .from("chamber_legislatures")
    .update({
      name: cleanName,
      starts_on: input.startsOn,
      ends_on: input.endsOn,
      total_seats: seats,
      ...(input.isCurrent !== undefined ? { status: input.isCurrent ? "active" : "planned" } : {}),
      updated_by: actorUser.id,
    })
    .eq("id", legislatureId)
    .eq("chamber_organization_id", ctx.chamber.id)
    .is("deleted_at", null)
    .select("*")
    .maybeSingle();

  if (error || !data) return { success: false, error: error?.message || "Legislatura não encontrada." };

  await recordLegislativeHistory(adminClient, {
    chamberOrganizationId: ctx.chamber.id,
    organizationId,
    entityType: "legislature",
    entityId: legislatureId,
    entityLabel: cleanName,
    action: "updated",
    summary: `Legislatura atualizada: ${cleanName} (${seats} cadeiras).`,
    afterSnapshot: data,
    actorUserId: actorUser.id,
  });

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/historico");
  return { success: true, data: data as ChamberLegislature };
}

export async function deleteChamberLegislatureAction(
  organizationId: string,
  legislatureId: string,
  reason?: string
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(legislatureId)) {
    return { success: false, error: "Identificador inválido." };
  }
  const supabase = await createClient();
  const {
    data: { user: actorUser },
  } = await supabase.auth.getUser();
  if (!actorUser) return { success: false, error: "Usuário não autenticado." };

  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Permissão insuficiente." };
  }

  const adminClient = getAdminSupabase();
  if (!adminClient) return { success: false, error: "Service role indisponível." };

  const { count: activeCount } = await adminClient
    .from("chamber_councilors")
    .select("id", { count: "exact", head: true })
    .eq("legislature_id", legislatureId)
    .is("deleted_at", null);

  if ((activeCount ?? 0) > 0) {
    return {
      success: false,
      error: `Esta legislatura possui ${activeCount} vereador(es) ativo(s). Arquive/mova os vereadores antes de removê-la.`,
    };
  }

  const { data: leg } = await adminClient
    .from("chamber_legislatures")
    .select("*")
    .eq("id", legislatureId)
    .eq("chamber_organization_id", ctx.chamber.id)
    .is("deleted_at", null)
    .maybeSingle();

  if (!leg) return { success: false, error: "Legislatura não encontrada." };
  if (leg.status === "active") {
    return { success: false, error: "Não é possível excluir a legislatura vigente; ative outra antes." };
  }

  const deleteReason = reason?.trim() || "Legislatura removida para Lixeira.";
  const { error } = await adminClient
    .from("chamber_legislatures")
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: actorUser.id,
      delete_reason: deleteReason,
      updated_by: actorUser.id,
    })
    .eq("id", legislatureId)
    .eq("chamber_organization_id", ctx.chamber.id);

  if (error) return { success: false, error: error.message };

  await recordLegislativeHistory(adminClient, {
    chamberOrganizationId: ctx.chamber.id,
    organizationId,
    entityType: "legislature",
    entityId: legislatureId,
    entityLabel: String(leg.name),
    action: "soft_deleted",
    summary: `Legislatura "${leg.name}" movida para Lixeira.`,
    reason: deleteReason,
    actorUserId: actorUser.id,
  });

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/historico");
  return { success: true };
}
