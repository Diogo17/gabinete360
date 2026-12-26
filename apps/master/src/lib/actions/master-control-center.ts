"use server";

import { randomBytes, randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import {
  assertPasswordSecurity,
  type ChamberGovernanceConfig,
  type ChamberMesaTerm,
  type ChamberCouncilor,
} from "@gabinete360/types";
import { cpQuery, requireVerifiedMasterContext } from "../supabase/control-plane";
import { MASTER_PERMISSIONS, logPlatformAuditEvent } from "../rbac";
import { createTenantAction, toggleTenantModuleEntitlementAction } from "./control-plane";
import { syncOrganizationOperationalStatus } from "./provision-helpers";
import { buildPixBrCodePayload } from "../billing/pix-brcode";
import {
  buildCouncilorAccessDeliveryPacket,
  buildManualChargeDeliveryPacket,
  sendMasterTransactionalEmail,
} from "../notifications/email-master";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getClientPortalBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_CLIENT_URL?.trim() ||
    process.env.CLIENT_APP_URL?.trim() ||
    "https://gabinete360-one.vercel.app"
  ).replace(/\/+$/, "");
}

function generateReadablePassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(10);
  let out = "G360@";
  for (let i = 0; i < 8; i += 1) {
    out += chars[bytes[i]! % chars.length];
  }
  return out;
}

function slugifySafe(input: string): string {
  return (input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

async function findAuthUserIdByEmail(adminClient: any, email: string): Promise<string | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const { data: rpcUserId } = await adminClient.rpc("find_auth_user_id_by_email", {
    p_email: clean,
  });
  if (typeof rpcUserId === "string" && UUID_REGEX.test(rpcUserId)) {
    return rpcUserId;
  }
  return null;
}

export interface ControlCenterPlatformSettings {
  id: number;
  pix_key: string;
  pix_key_type: "cpf" | "cnpj" | "email" | "telefone" | "aleatoria";
  beneficiary_name: string;
  beneficiary_city: string;
  beneficiary_document: string | null;
  default_boleto_instructions: string;
  support_email: string | null;
  support_whatsapp: string | null;
}

export interface ControlCenterChargeRow {
  id: string;
  payment_id_code: string;
  tenant_id: string;
  organization_id: string | null;
  plan_id: string | null;
  reference_month: string;
  description: string;
  amount_cents: number;
  payment_method: "pix" | "boleto" | "pix_e_boleto";
  pix_payload_emv: string | null;
  boleto_digitable_line: string | null;
  boleto_url: string | null;
  due_date: string;
  chamber_email: string;
  status: "pending" | "sent" | "paid" | "overdue" | "cancelled";
  sent_at: string | null;
  paid_at: string | null;
  paid_note: string | null;
  auto_activate_on_paid: boolean;
  created_at: string;
}

export interface ControlCenterChamberSummary {
  organizationId: string;
  tenantId: string | null;
  name: string;
  slug: string;
  municipality: string;
  state: string;
  status: "active" | "suspended" | "provisioning";
  portalSlug: string;
  portalEnabled: boolean;
  planId: string | null;
  planKey: string;
  planName: string;
  planPriceCents: number;
  subscriptionStatus: string;
  subscriptionEndsAt: string | null;
  chamberContactEmail: string | null;
  chamberContactName: string | null;
  chamberContactPhone: string | null;
  legislatureId: string | null;
  legislatureName: string | null;
  totalSeats: number;
  includeVice2: boolean;
  enabledModuleKeys: string[];
  councilors: Array<{
    id: string;
    parliamentaryName: string;
    fullName: string;
    party: string | null;
    seatNumber: number | null;
    isVotingActive: boolean;
    mandateStatus: string;
    userId: string | null;
    loginEmail: string | null;
    institutionalEmail: string | null;
    cabinetOrganizationId: string | null;
    cabinetName: string | null;
    cabinetSlug: string | null;
    cabinetStatus: string | null;
    isPresident: boolean;
  }>;
  charges: ControlCenterChargeRow[];
}

export async function getMasterControlCenterOverviewAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;

  const [
    orgsRes,
    tenantsRes,
    subsRes,
    plansRes,
    modulesRes,
    entRes,
    contactsRes,
    profilesRes,
    legRes,
    govRes,
    mesaRes,
    councilorsRes,
    billingSettingsRes,
    chargesRes,
  ] = await Promise.all([
    adminClient.from("organizations").select("*").order("created_at", { ascending: false }),
    cpQuery<any[]>(adminClient, "platform_tenants", (t) => t.select("*")),
    cpQuery<any[]>(adminClient, "tenant_subscriptions", (t) =>
      t.select("*").order("created_at", { ascending: false })
    ),
    cpQuery<any[]>(adminClient, "platform_plans", (t) =>
      t.select("*").order("created_at", { ascending: true })
    ),
    cpQuery<any[]>(adminClient, "platform_modules", (t) =>
      t.select("*").order("module_key", { ascending: true })
    ),
    cpQuery<any[]>(adminClient, "tenant_module_entitlements", (t) => t.select("*")),
    cpQuery<any[]>(adminClient, "platform_tenant_contacts", (t) => t.select("*")),
    adminClient.from("parliamentary_profiles").select("organization_id, portal_slug, portal_enabled"),
    adminClient.from("chamber_legislatures").select("*").order("starts_on", { ascending: false }),
    adminClient.from("chamber_governance_configs").select("*"),
    adminClient
      .from("chamber_mesa_terms")
      .select("*")
      .eq("status", "active")
      .is("deleted_at", null),
    adminClient.from("chamber_councilors").select("*").is("deleted_at", null),
    cpQuery<any>(adminClient, "platform_billing_settings", (t) =>
      t.select("*").eq("id", 1).maybeSingle()
    ),
    cpQuery<any[]>(adminClient, "manual_billing_charges", (t) =>
      t.select("*").order("created_at", { ascending: false }).limit(200)
    ),
  ]);

  const orgs = orgsRes.data ?? [];
  const orgById = new Map<string, any>(orgs.map((o: any) => [String(o.id), o]));
  const tenants = tenantsRes.data ?? [];
  const tenantById = new Map<string, any>(tenants.map((t: any) => [String(t.id), t]));
  const plans = plansRes.data ?? [];
  const planById = new Map<string, any>(plans.map((p: any) => [String(p.id), p]));
  const modules = modulesRes.data ?? [];
  const moduleById = new Map<string, any>(modules.map((m: any) => [String(m.id), m]));

  const subByTenant = new Map<string, any>();
  for (const s of subsRes.data ?? []) {
    if (!subByTenant.has(String(s.tenant_id))) {
      subByTenant.set(String(s.tenant_id), s);
    }
  }

  const contactByTenant = new Map<string, any>();
  for (const ct of contactsRes.data ?? []) {
    if (!contactByTenant.has(String(ct.tenant_id)) || ct.is_primary) {
      contactByTenant.set(String(ct.tenant_id), ct);
    }
  }

  const entsByTenant = new Map<string, string[]>();
  for (const e of entRes.data ?? []) {
    if (e.status !== "enabled") continue;
    const mod = moduleById.get(String(e.module_id));
    if (!mod) continue;
    const tid = String(e.tenant_id);
    const arr = entsByTenant.get(tid) ?? [];
    arr.push(String(mod.module_key));
    entsByTenant.set(tid, arr);
  }

  const portalByOrg = new Map<string, any>(
    (profilesRes.data ?? []).map((p: any) => [String(p.organization_id), p])
  );
  const legByChamber = new Map<string, any>();
  for (const l of legRes.data ?? []) {
    const cid = String(l.chamber_organization_id);
    if (!legByChamber.has(cid) || l.status === "active") {
      legByChamber.set(cid, l);
    }
  }
  const govByChamber = new Map<string, ChamberGovernanceConfig>(
    (govRes.data ?? []).map((g: any) => [String(g.organization_id), g as ChamberGovernanceConfig])
  );
  const presidentCouncilorIds = new Set<string>(
    ((mesaRes.data ?? []) as ChamberMesaTerm[])
      .filter((m) => m.mesa_role === "presidente")
      .map((m) => m.councilor_id)
  );

  // Resolve e-mail de login dos vereadores vinculados
  const councilorRows = (councilorsRes.data ?? []) as ChamberCouncilor[];
  const uniqueUserIds = Array.from(
    new Set(councilorRows.map((c) => c.user_id).filter((id): id is string => Boolean(id)))
  );
  const authEmailByUserId = new Map<string, string>();
  await Promise.all(
    uniqueUserIds.map(async (uid) => {
      try {
        const res = await adminClient.auth.admin.getUserById(uid);
        if (res?.data?.user?.email) {
          authEmailByUserId.set(uid, String(res.data.user.email));
        }
      } catch {
        // Silencioso
      }
    })
  );

  const charges = (chargesRes.data ?? []) as ControlCenterChargeRow[];
  const chargesByTenant = new Map<string, ControlCenterChargeRow[]>();
  for (const ch of charges) {
    const tid = String(ch.tenant_id);
    const list = chargesByTenant.get(tid) ?? [];
    list.push(ch);
    chargesByTenant.set(tid, list);
  }

  const chamberOrgs = orgs.filter((o: any) => o.kind === "chamber");
  const chambers: ControlCenterChamberSummary[] = chamberOrgs.map((org: any) => {
    const tid = org.platform_tenant_id ? String(org.platform_tenant_id) : null;
    const tenant = tid ? tenantById.get(tid) : null;
    const sub = tid ? subByTenant.get(tid) : null;
    const plan = sub?.plan_id ? planById.get(String(sub.plan_id)) : null;
    const contact = tid ? contactByTenant.get(tid) : null;
    const leg = legByChamber.get(String(org.id));
    const gov = govByChamber.get(String(org.id));
    const portal = portalByOrg.get(String(org.id));
    const vice2 = Array.isArray(gov?.mesa_roles_config)
      ? gov.mesa_roles_config.find((r) => r.key === "vice_presidente_2")
      : null;

    const myCouncilors = councilorRows
      .filter((c) => c.chamber_organization_id === org.id)
      .sort((a, b) => (a.seat_number ?? 999) - (b.seat_number ?? 999))
      .map((c) => {
        const cab = c.cabinet_organization_id ? orgById.get(c.cabinet_organization_id) : null;
        return {
          id: c.id,
          parliamentaryName: c.parliamentary_name,
          fullName: c.full_name,
          party: c.party ?? null,
          seatNumber: c.seat_number ?? null,
          isVotingActive: Boolean(c.is_voting_active),
          mandateStatus: c.mandate_status,
          userId: c.user_id ?? null,
          loginEmail:
            (c.user_id ? authEmailByUserId.get(c.user_id) : null) ??
            c.institutional_email ??
            null,
          institutionalEmail: c.institutional_email ?? null,
          cabinetOrganizationId: c.cabinet_organization_id ?? null,
          cabinetName: cab?.name ?? null,
          cabinetSlug: cab?.slug ?? null,
          cabinetStatus: cab?.status ?? null,
          isPresident: presidentCouncilorIds.has(c.id),
        };
      });

    return {
      organizationId: String(org.id),
      tenantId: tid,
      name: String(org.name),
      slug: String(org.slug || ""),
      municipality: String(org.municipality || "Município"),
      state: String(org.state || "MG"),
      status:
        org.status === "suspended" || tenant?.status === "suspended"
          ? "suspended"
          : org.status === "active"
            ? "active"
            : "provisioning",
      portalSlug: portal?.portal_slug || String(org.slug || ""),
      portalEnabled: portal ? Boolean(portal.portal_enabled) : true,
      planId: plan?.id ? String(plan.id) : null,
      planKey: String(plan?.plan_key || "chamber"),
      planName: String(plan?.name || "Câmara Municipal Enterprise"),
      planPriceCents: Number(plan?.limits?.price_cents || 390000),
      subscriptionStatus: String(sub?.status || "active"),
      subscriptionEndsAt: sub?.ends_at ?? null,
      chamberContactEmail: contact?.email ?? null,
      chamberContactName: contact?.name ?? null,
      chamberContactPhone: contact?.phone ?? null,
      legislatureId: leg?.id ?? null,
      legislatureName: leg?.name ?? null,
      totalSeats: Number(leg?.total_seats || 15),
      includeVice2: vice2 ? vice2.active !== false : true,
      enabledModuleKeys: tid
        ? entsByTenant.get(tid) ?? modules.map((m: any) => String(m.module_key))
        : modules.map((m: any) => String(m.module_key)),
      councilors: myCouncilors,
      charges: tid ? chargesByTenant.get(tid) ?? [] : [],
    };
  });

  const billingSettings: ControlCenterPlatformSettings = billingSettingsRes.data
    ? {
        id: 1,
        pix_key: String(billingSettingsRes.data.pix_key || ""),
        pix_key_type: billingSettingsRes.data.pix_key_type || "cnpj",
        beneficiary_name: String(
          billingSettingsRes.data.beneficiary_name || "GABINETE 360 TECNOLOGIA"
        ),
        beneficiary_city: String(billingSettingsRes.data.beneficiary_city || "JANUARIA"),
        beneficiary_document: billingSettingsRes.data.beneficiary_document ?? null,
        default_boleto_instructions: String(
          billingSettingsRes.data.default_boleto_instructions || ""
        ),
        support_email: billingSettingsRes.data.support_email ?? null,
        support_whatsapp: billingSettingsRes.data.support_whatsapp ?? null,
      }
    : {
        id: 1,
        pix_key: "",
        pix_key_type: "cnpj",
        beneficiary_name: "GABINETE 360 TECNOLOGIA",
        beneficiary_city: "JANUARIA",
        beneficiary_document: null,
        default_boleto_instructions:
          "Pagamento referente à assinatura do sistema Gabinete Digital 360°. Informe o ID do Pagamento no comprovante.",
        support_email: null,
        support_whatsapp: null,
      };

  return {
    success: true as const,
    data: {
      chambers,
      plans: plans.map((p: any) => ({
        id: String(p.id),
        plan_key: String(p.plan_key),
        name: String(p.name),
        price_cents: Number(p.limits?.price_cents || 0),
      })),
      modules: modules.map((m: any) => ({
        id: String(m.id),
        module_key: String(m.module_key),
        name: String(m.name),
        description: String(m.description || ""),
      })),
      billingSettings,
      charges,
      clientPortalUrl: getClientPortalBaseUrl(),
    },
  };
}

export async function createChamberQuickWorkflowAction(input: {
  name: string;
  slug: string;
  municipality: string;
  state: string;
  planKey: string;
  totalSeats: number;
  includeVice2: boolean;
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  presidentEmail: string;
  presidentPassword: string;
  enabledModuleKeys?: string[];
}) {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const res = await createTenantAction({
    name: input.name,
    slug: input.slug,
    customer_type: "municipal_chamber",
    city: input.municipality,
    state: input.state,
    plan_key: input.planKey || "chamber",
    contact_name: input.contactName,
    contact_email: input.contactEmail,
    contact_phone: input.contactPhone,
    owner_email: input.presidentEmail,
    owner_password: input.presidentPassword,
    total_seats: input.totalSeats,
    include_vice_2: input.includeVice2,
    portal_enabled: true,
  });

  if (!res.success || !res.data) {
    return { success: false as const, error: res.error || "Erro ao criar Câmara." };
  }

  const tenantId = String(res.data.id);
  const chamberOrgId = String(res.data.external_runtime_org_id || "");

  // Ajusta módulos habilitados se seleção customizada foi informada
  if (input.enabledModuleKeys && input.enabledModuleKeys.length > 0) {
    const modsRes = await cpQuery<any[]>(auth.ctx.adminClient, "platform_modules", (t) =>
      t.select("id, module_key")
    );
    const wanted = new Set(input.enabledModuleKeys);
    for (const m of modsRes.data ?? []) {
      await toggleTenantModuleEntitlementAction(
        tenantId,
        String(m.id),
        String(m.module_key),
        wanted.has(String(m.module_key))
      );
    }
  }

  revalidatePath("/controle");
  return {
    success: true as const,
    tenantId,
    chamberOrganizationId: chamberOrgId,
    slug: String(res.data.slug || input.slug),
  };
}

export async function updateChamberAccessAndModulesAction(
  chamberOrganizationId: string,
  input: {
    status: "active" | "suspended";
    planKey?: string;
    subscriptionEndsAt?: string | null;
    totalSeats?: number;
    includeVice2?: boolean;
    enabledModuleKeys?: string[];
    cascadeToCabinets?: boolean;
  }
) {
  if (!UUID_REGEX.test(chamberOrganizationId)) {
    return { success: false as const, error: "Câmara inválida." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { data: org } = await adminClient
    .from("organizations")
    .select("id, platform_tenant_id, name, slug")
    .eq("id", chamberOrganizationId)
    .maybeSingle();

  if (!org) return { success: false as const, error: "Câmara não localizada." };

  const nextStatus = input.status;
  await syncOrganizationOperationalStatus(adminClient, chamberOrganizationId, nextStatus);

  if (input.cascadeToCabinets) {
    const { data: childCabs } = await adminClient
      .from("organizations")
      .select("id")
      .eq("parent_chamber_org_id", chamberOrganizationId);
    for (const cab of childCabs ?? []) {
      await syncOrganizationOperationalStatus(adminClient, String(cab.id), nextStatus);
    }
  }

  const tenantId = org.platform_tenant_id ? String(org.platform_tenant_id) : null;
  if (tenantId) {
    await cpQuery(adminClient, "platform_tenants", (t) =>
      t
        .update({
          status: nextStatus,
          lifecycle_state: nextStatus === "active" ? "active" : "closing",
          updated_at: new Date().toISOString(),
        })
        .eq("id", tenantId)
    );

    const subRes = await cpQuery<any>(adminClient, "tenant_subscriptions", (t) =>
      t
        .select("id, plan_id")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    );

    let resolvedPlanId = subRes.data?.plan_id ?? null;
    if (input.planKey) {
      const planRes = await cpQuery<any>(adminClient, "platform_plans", (t) =>
        t.select("id").eq("plan_key", input.planKey).maybeSingle()
      );
      if (planRes.data?.id) resolvedPlanId = planRes.data.id;
    }

    if (subRes.data?.id) {
      await cpQuery(adminClient, "tenant_subscriptions", (t) =>
        t
          .update({
            status: nextStatus === "active" ? "active" : "past_due",
            plan_id: resolvedPlanId,
            ends_at: input.subscriptionEndsAt || null,
          })
          .eq("id", subRes.data.id)
      );
    }

    if (input.enabledModuleKeys) {
      const modsRes = await cpQuery<any[]>(adminClient, "platform_modules", (t) =>
        t.select("id, module_key")
      );
      const wanted = new Set(input.enabledModuleKeys);
      for (const m of modsRes.data ?? []) {
        await toggleTenantModuleEntitlementAction(
          tenantId,
          String(m.id),
          String(m.module_key),
          wanted.has(String(m.module_key))
        );
      }
    }
  }

  if (input.totalSeats && input.totalSeats >= 5 && input.totalSeats <= 100) {
    await adminClient
      .from("chamber_legislatures")
      .update({ total_seats: input.totalSeats })
      .eq("chamber_organization_id", chamberOrganizationId)
      .eq("status", "active");
  }

  if (input.includeVice2 !== undefined) {
    const { data: cfg } = await adminClient
      .from("chamber_governance_configs")
      .select("mesa_roles_config")
      .eq("organization_id", chamberOrganizationId)
      .maybeSingle();

    const baseRoles: any[] = Array.isArray(cfg?.mesa_roles_config)
      ? cfg.mesa_roles_config
      : [
          { key: "presidente", label: "Presidente da Câmara", active: true, sort_order: 1, required: true },
          { key: "vice_presidente_1", label: "1º Vice-Presidente", active: true, sort_order: 2 },
          { key: "vice_presidente_2", label: "2º Vice-Presidente", active: input.includeVice2, sort_order: 3 },
          { key: "secretario_1", label: "1º Secretário", active: true, sort_order: 4 },
          { key: "secretario_2", label: "2º Secretário", active: true, sort_order: 5 },
        ];

    const updatedRoles = baseRoles.map((r: any) =>
      r.key === "vice_presidente_2" ? { ...r, active: input.includeVice2 } : r
    );
    await adminClient
      .from("chamber_governance_configs")
      .update({ mesa_roles_config: updatedRoles })
      .eq("organization_id", chamberOrganizationId);
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "control_center.chamber.access_updated",
    resourceType: "organizations",
    resourceId: chamberOrganizationId,
    tenantId,
    metadata: {
      status: nextStatus,
      planKey: input.planKey,
      totalSeats: input.totalSeats,
      includeVice2: input.includeVice2,
      modulesCount: input.enabledModuleKeys?.length,
    },
  });

  revalidatePath("/controle");
  revalidatePath("/clientes");
  revalidatePath("/organizacoes");
  return { success: true as const };
}

export async function createCouncilorFromControlCenterAction(
  chamberOrganizationId: string,
  input: {
    fullName: string;
    parliamentaryName: string;
    party?: string;
    seatNumber?: number | null;
    loginEmail: string;
    password?: string;
    createIndividualCabinet: boolean;
    cabinetPlanKey?: string;
    sendEmail: boolean;
  }
) {
  if (!UUID_REGEX.test(chamberOrganizationId)) {
    return { success: false as const, error: "Câmara inválida." };
  }
  const cleanEmail = input.loginEmail.trim().toLowerCase();
  if (!EMAIL_REGEX.test(cleanEmail)) {
    return { success: false as const, error: "Informe um e-mail de login válido." };
  }
  if (input.fullName.trim().length < 3 || input.parliamentaryName.trim().length < 2) {
    return { success: false as const, error: "Informe nome completo e nome parlamentar." };
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;

  const { data: chamberOrg } = await adminClient
    .from("organizations")
    .select("id, name, slug, municipality, state")
    .eq("id", chamberOrganizationId)
    .eq("kind", "chamber")
    .maybeSingle();

  if (!chamberOrg) {
    return { success: false as const, error: "Câmara Municipal não encontrada." };
  }

  const { data: leg } = await adminClient
    .from("chamber_legislatures")
    .select("id")
    .eq("chamber_organization_id", chamberOrganizationId)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();

  if (!leg?.id) {
    return { success: false as const, error: "Nenhuma legislatura ativa encontrada nesta Câmara." };
  }

  const { data: chamberWs } = await adminClient
    .from("workspaces")
    .select("id")
    .eq("organization_id", chamberOrganizationId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  const tempPassword =
    input.password?.trim() && input.password.trim().length >= 8
      ? input.password.trim()
      : generateReadablePassword();

  const pwSec = await assertPasswordSecurity(tempPassword);
  if (!pwSec.ok) {
    return { success: false as const, error: pwSec.error || "Senha rejeitada pela política de segurança." };
  }

  let authUserId = await findAuthUserIdByEmail(adminClient, cleanEmail);
  if (authUserId) {
    await adminClient.auth.admin.updateUserById(authUserId, {
      password: tempPassword,
      email_confirm: true,
    });
  } else {
    const createdUser = await adminClient.auth.admin.createUser({
      email: cleanEmail,
      password: tempPassword,
      email_confirm: true,
      user_metadata: {
        display_name: input.parliamentaryName.trim(),
        institutional_role: "Vereador",
      },
    });
    if (createdUser.error || !createdUser.data?.user?.id) {
      return {
        success: false as const,
        error: createdUser.error?.message || "Erro ao criar conta Auth do vereador.",
      };
    }
    authUserId = createdUser.data.user.id;
  }

  await adminClient.from("profiles").upsert(
    {
      user_id: authUserId,
      display_name: input.parliamentaryName.trim(),
      institutional_role: "Vereador",
    },
    { onConflict: "user_id" }
  );

  // Garante vínculo ativo na Câmara
  await adminClient.from("memberships").upsert(
    {
      organization_id: chamberOrganizationId,
      user_id: authUserId,
      role: "councilor",
      status: "active",
    },
    { onConflict: "organization_id,user_id" }
  );

  // Cria gabinete individual vinculado se solicitado
  let cabinetOrgId: string | null = null;
  let cabinetName: string | null = null;
  if (input.createIndividualCabinet) {
    const baseSlug = `${slugifySafe(input.parliamentaryName)}-${slugifySafe(String(chamberOrg.municipality || chamberOrg.slug))}`.slice(
      0,
      58
    );
    const cabSlug = `${baseSlug}-${randomBytes(2).toString("hex")}`;
    const cabDisplay = `Gabinete ${input.parliamentaryName.trim()}`;
    const cabRes = await createTenantAction({
      name: cabDisplay,
      slug: cabSlug,
      customer_type: "individual_cabinet",
      parent_chamber_org_id: chamberOrganizationId,
      city: chamberOrg.municipality || undefined,
      state: chamberOrg.state || undefined,
      plan_key: input.cabinetPlanKey || "pro",
      contact_name: input.fullName.trim(),
      contact_email: cleanEmail,
      owner_email: cleanEmail,
      owner_password: tempPassword,
      parliamentarian_name: input.parliamentaryName.trim(),
      party: input.party?.trim() || undefined,
      portal_enabled: true,
    });
    if (cabRes.success && cabRes.data?.external_runtime_org_id) {
      cabinetOrgId = String(cabRes.data.external_runtime_org_id);
      cabinetName = cabDisplay;
    }
  }

  let councRow: { id: string } | null = null;
  if (cabinetOrgId) {
    const { data: existingCreated } = await adminClient
      .from("chamber_councilors")
      .select("id")
      .eq("chamber_organization_id", chamberOrganizationId)
      .eq("legislature_id", leg.id)
      .eq("user_id", authUserId)
      .is("deleted_at", null)
      .maybeSingle();

    if (existingCreated?.id) {
      const { data: updRow, error: updErr } = await adminClient
        .from("chamber_councilors")
        .update({
          cabinet_organization_id: cabinetOrgId,
          chamber_workspace_id: chamberWs?.id ?? null,
          seat_number: input.seatNumber ?? null,
          institutional_email: cleanEmail,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingCreated.id)
        .select("id")
        .single();
      if (updErr) return { success: false as const, error: updErr.message };
      councRow = updRow;
    }
  }

  if (!councRow) {
    const { data: insRow, error: councErr } = await adminClient
      .from("chamber_councilors")
      .insert({
        chamber_organization_id: chamberOrganizationId,
        legislature_id: leg.id,
        cabinet_organization_id: cabinetOrgId,
        chamber_workspace_id: chamberWs?.id ?? null,
        user_id: authUserId,
        seat_number: input.seatNumber ?? null,
        full_name: input.fullName.trim(),
        parliamentary_name: input.parliamentaryName.trim(),
        party: input.party?.trim() || null,
        institutional_email: cleanEmail,
        mandate_status: "titular",
        is_voting_active: true,
        joined_on: new Date().toISOString().slice(0, 10),
      })
      .select("id")
      .single();

    if (councErr) {
      return { success: false as const, error: councErr.message };
    }
    councRow = insRow;
  }

  const loginUrl = `${getClientPortalBaseUrl()}/login`;
  const packet = buildCouncilorAccessDeliveryPacket({
    chamberName: String(chamberOrg.name),
    councilorName: input.parliamentaryName.trim(),
    cabinetName,
    loginEmail: cleanEmail,
    temporaryPassword: tempPassword,
    loginUrl,
  });

  const emailResult = input.sendEmail
    ? await sendMasterTransactionalEmail({
        to: cleanEmail,
        subject: packet.subject,
        html: packet.html,
        text: packet.text,
      })
    : { sent: false as const, provider: "none" as const, reason: "provider_not_configured" as const };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "control_center.councilor.created",
    resourceType: "chamber_councilors",
    resourceId: String(councRow?.id || ""),
    metadata: {
      chamberOrganizationId,
      cabinetOrgId,
      emailSent: emailResult.sent,
    },
  });

  revalidatePath("/controle");
  revalidatePath("/organizacoes");
  return {
    success: true as const,
    councilorId: String(councRow?.id || ""),
    emailResult,
    accessPacket: {
      councilorName: input.parliamentaryName.trim(),
      loginEmail: cleanEmail,
      temporaryPassword: tempPassword,
      loginUrl,
      copyableText: packet.text,
    },
  };
}

export async function toggleCouncilorAccessFromControlCenterAction(
  chamberOrganizationId: string,
  councilorId: string,
  mode: "activate" | "suspend"
) {
  if (!UUID_REGEX.test(chamberOrganizationId) || !UUID_REGEX.test(councilorId)) {
    return { success: false as const, error: "Identificadores inválidos." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { data: c } = await adminClient
    .from("chamber_councilors")
    .select("*")
    .eq("id", councilorId)
    .eq("chamber_organization_id", chamberOrganizationId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!c) return { success: false as const, error: "Vereador não encontrado nesta Câmara." };

  const isActivate = mode === "activate";
  await adminClient
    .from("chamber_councilors")
    .update({
      is_voting_active: isActivate,
      updated_at: new Date().toISOString(),
    })
    .eq("id", councilorId);

  if (c.user_id) {
    await adminClient
      .from("memberships")
      .update({ status: isActivate ? "active" : "suspended" })
      .eq("organization_id", chamberOrganizationId)
      .eq("user_id", c.user_id);

    if (c.cabinet_organization_id) {
      await adminClient
        .from("memberships")
        .update({ status: isActivate ? "active" : "suspended" })
        .eq("organization_id", c.cabinet_organization_id)
        .eq("user_id", c.user_id);
    }
  }

  if (c.cabinet_organization_id) {
    await syncOrganizationOperationalStatus(
      adminClient,
      String(c.cabinet_organization_id),
      isActivate ? "active" : "suspended"
    );
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: isActivate
      ? "control_center.councilor.activated"
      : "control_center.councilor.suspended",
    resourceType: "chamber_councilors",
    resourceId: councilorId,
    metadata: { chamberOrganizationId },
  });

  revalidatePath("/controle");
  return { success: true as const };
}

export async function resetAndSendCouncilorCredentialsAction(
  chamberOrganizationId: string,
  councilorId: string,
  input: {
    loginEmail?: string;
    newPassword?: string;
    sendEmail: boolean;
  }
) {
  if (!UUID_REGEX.test(chamberOrganizationId) || !UUID_REGEX.test(councilorId)) {
    return { success: false as const, error: "Identificadores inválidos." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const [{ data: c }, { data: chamberOrg }] = await Promise.all([
    adminClient
      .from("chamber_councilors")
      .select("*")
      .eq("id", councilorId)
      .eq("chamber_organization_id", chamberOrganizationId)
      .is("deleted_at", null)
      .maybeSingle(),
    adminClient
      .from("organizations")
      .select("id, name")
      .eq("id", chamberOrganizationId)
      .maybeSingle(),
  ]);

  if (!c || !chamberOrg) return { success: false as const, error: "Vereador ou Câmara não localizados." };

  let targetEmail = (input.loginEmail || c.institutional_email || "").trim().toLowerCase();
  if (!targetEmail && c.user_id) {
    const uRes = await adminClient.auth.admin.getUserById(c.user_id);
    targetEmail = String(uRes?.data?.user?.email || "").toLowerCase();
  }
  if (!EMAIL_REGEX.test(targetEmail)) {
    return { success: false as const, error: "Informe um e-mail de login válido para este vereador." };
  }

  const tempPassword =
    input.newPassword?.trim() && input.newPassword.trim().length >= 8
      ? input.newPassword.trim()
      : generateReadablePassword();

  const pwSec = await assertPasswordSecurity(tempPassword);
  if (!pwSec.ok) {
    return { success: false as const, error: pwSec.error || "Senha rejeitada pela política de segurança." };
  }

  let resolvedUserId = (c.user_id as string | null) ?? (await findAuthUserIdByEmail(adminClient, targetEmail));
  if (resolvedUserId) {
    const updRes = await adminClient.auth.admin.updateUserById(resolvedUserId, {
      email: targetEmail,
      password: tempPassword,
      email_confirm: true,
    });
    if (updRes.error) {
      return { success: false as const, error: updRes.error.message };
    }
  } else {
    const crtRes = await adminClient.auth.admin.createUser({
      email: targetEmail,
      password: tempPassword,
      email_confirm: true,
      user_metadata: {
        display_name: c.parliamentary_name,
        institutional_role: "Vereador",
      },
    });
    if (crtRes.error || !crtRes.data?.user?.id) {
      return { success: false as const, error: crtRes.error?.message || "Erro ao gerar usuário Auth." };
    }
    resolvedUserId = crtRes.data.user.id;
  }

  await adminClient
    .from("chamber_councilors")
    .update({
      user_id: resolvedUserId,
      institutional_email: c.institutional_email || targetEmail,
      updated_at: new Date().toISOString(),
    })
    .eq("id", councilorId);

  await adminClient.from("memberships").upsert(
    {
      organization_id: chamberOrganizationId,
      user_id: resolvedUserId,
      role: "councilor",
      status: "active",
    },
    { onConflict: "organization_id,user_id" }
  );

  if (c.cabinet_organization_id) {
    await adminClient.from("memberships").upsert(
      {
        organization_id: c.cabinet_organization_id,
        user_id: resolvedUserId,
        role: "parliamentarian",
        status: "active",
      },
      { onConflict: "organization_id,user_id" }
    );
  }

  const loginUrl = `${getClientPortalBaseUrl()}/login`;
  const packet = buildCouncilorAccessDeliveryPacket({
    chamberName: String(chamberOrg.name),
    councilorName: String(c.parliamentary_name),
    loginEmail: targetEmail,
    temporaryPassword: tempPassword,
    loginUrl,
  });

  const emailResult = input.sendEmail
    ? await sendMasterTransactionalEmail({
        to: targetEmail,
        subject: packet.subject,
        html: packet.html,
        text: packet.text,
      })
    : { sent: false as const, provider: "none" as const, reason: "provider_not_configured" as const };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "control_center.councilor.credentials_issued",
    resourceType: "chamber_councilors",
    resourceId: councilorId,
    metadata: { chamberOrganizationId, emailSent: emailResult.sent },
  });

  revalidatePath("/controle");
  return {
    success: true as const,
    emailResult,
    accessPacket: {
      councilorName: String(c.parliamentary_name),
      loginEmail: targetEmail,
      temporaryPassword: tempPassword,
      loginUrl,
      copyableText: packet.text,
    },
  };
}

export async function savePlatformBillingSettingsAction(input: {
  pixKey: string;
  pixKeyType: "cpf" | "cnpj" | "email" | "telefone" | "aleatoria";
  beneficiaryName: string;
  beneficiaryCity: string;
  beneficiaryDocument?: string;
  defaultBoletoInstructions: string;
  supportEmail?: string;
  supportWhatsapp?: string;
}) {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const upd = await cpQuery(adminClient, "platform_billing_settings", (t) =>
    t.upsert(
      {
        id: 1,
        pix_key: input.pixKey.trim(),
        pix_key_type: input.pixKeyType,
        beneficiary_name: input.beneficiaryName.trim() || "GABINETE 360 TECNOLOGIA",
        beneficiary_city: input.beneficiaryCity.trim() || "JANUARIA",
        beneficiary_document: input.beneficiaryDocument?.trim() || null,
        default_boleto_instructions:
          input.defaultBoletoInstructions.trim() ||
          "Pagamento referente à assinatura Gabinete Digital 360°.",
        support_email: input.supportEmail?.trim() || null,
        support_whatsapp: input.supportWhatsapp?.trim() || null,
        updated_by: admin.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    )
  );

  if (upd.error) return { success: false as const, error: upd.error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "control_center.billing_settings.updated",
    resourceType: "platform_billing_settings",
    resourceId: "1",
    metadata: { pixKeyType: input.pixKeyType, hasPixKey: Boolean(input.pixKey.trim()) },
  });

  revalidatePath("/controle");
  return { success: true as const };
}

export async function createManualBillingChargeAction(input: {
  tenantId: string;
  organizationId: string;
  planId?: string | null;
  referenceMonth: string;
  description: string;
  amountCents: number;
  paymentMethod: "pix" | "boleto" | "pix_e_boleto";
  boletoDigitableLine?: string;
  boletoUrl?: string;
  dueDate: string;
  chamberEmail: string;
  autoActivateOnPaid?: boolean;
  sendEmailNow?: boolean;
}) {
  if (!UUID_REGEX.test(input.tenantId) || !UUID_REGEX.test(input.organizationId)) {
    return { success: false as const, error: "Câmara/Inquilino inválido para cobrança." };
  }
  if (!EMAIL_REGEX.test(input.chamberEmail.trim())) {
    return { success: false as const, error: "Informe um e-mail válido da Câmara para envio." };
  }
  if (!Number.isFinite(input.amountCents) || input.amountCents <= 0 || input.amountCents > 2147483647) {
    return { success: false as const, error: "Informe um valor positivo válido em reais." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) {
    return { success: false as const, error: "Informe uma data de vencimento válida (YYYY-MM-DD)." };
  }
  if (input.boletoUrl?.trim() && !/^https?:\/\//i.test(input.boletoUrl.trim())) {
    return { success: false as const, error: "O link do boleto deve iniciar com https:// ou http://." };
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const [settingsRes, orgRes, codeRes] = await Promise.all([
    cpQuery<any>(adminClient, "platform_billing_settings", (t) =>
      t.select("*").eq("id", 1).maybeSingle()
    ),
    adminClient.from("organizations").select("name").eq("id", input.organizationId).maybeSingle(),
    adminClient.rpc("next_manual_billing_code"),
  ]);

  const settings = settingsRes.data || {};
  const year = new Date().getFullYear();
  const paymentIdCode =
    typeof codeRes.data === "string" && codeRes.data.startsWith("G360-")
      ? codeRes.data
      : `G360-${year}-${randomBytes(3).toString("hex").toUpperCase()}`;

  const includesPix = input.paymentMethod === "pix" || input.paymentMethod === "pix_e_boleto";
  const pixPayloadEmv = includesPix
    ? buildPixBrCodePayload({
        pixKey: String(settings.pix_key || ""),
        beneficiaryName: String(settings.beneficiary_name || "GABINETE 360 TECNOLOGIA"),
        beneficiaryCity: String(settings.beneficiary_city || "JANUARIA"),
        amountCents: Math.round(input.amountCents),
        txid: paymentIdCode,
        description: input.referenceMonth,
      })
    : null;

  const ins = await cpQuery<any>(adminClient, "manual_billing_charges", (t) =>
    t
      .insert({
        id: randomUUID(),
        payment_id_code: paymentIdCode,
        tenant_id: input.tenantId,
        organization_id: input.organizationId,
        plan_id: input.planId && UUID_REGEX.test(input.planId) ? input.planId : null,
        reference_month: input.referenceMonth.trim(),
        description: input.description.trim(),
        amount_cents: Math.round(input.amountCents),
        payment_method: input.paymentMethod,
        pix_payload_emv: pixPayloadEmv,
        boleto_digitable_line: input.boletoDigitableLine?.trim() || null,
        boleto_url: input.boletoUrl?.trim() || null,
        due_date: input.dueDate,
        chamber_email: input.chamberEmail.trim().toLowerCase(),
        status: "pending",
        auto_activate_on_paid: input.autoActivateOnPaid !== false,
        created_by: admin.id,
      })
      .select("*")
      .single()
  );

  if (ins.error || !ins.data) {
    return {
      success: false as const,
      error: ins.error?.message || "Erro ao registrar cobrança por ID.",
    };
  }

  const charge = ins.data as ControlCenterChargeRow;
  const chamberName = String(orgRes.data?.name || "Câmara Municipal");
  const packet = buildManualChargeDeliveryPacket({
    paymentIdCode: charge.payment_id_code,
    chamberName,
    referenceMonth: charge.reference_month,
    description: charge.description,
    amountCents: charge.amount_cents,
    dueDate: charge.due_date,
    paymentMethod: charge.payment_method,
    beneficiaryName: String(settings.beneficiary_name || "GABINETE 360 TECNOLOGIA"),
    pixKey: settings.pix_key || null,
    pixPayloadEmv: charge.pix_payload_emv,
    boletoDigitableLine: charge.boleto_digitable_line,
    boletoUrl: charge.boleto_url,
    instructions: settings.default_boleto_instructions || null,
  });

  let emailResult: { sent: boolean; reason?: string; error?: string } = { sent: false };
  if (input.sendEmailNow) {
    emailResult = await sendMasterTransactionalEmail({
      to: charge.chamber_email,
      subject: packet.subject,
      html: packet.html,
      text: packet.text,
    });
    if (emailResult.sent) {
      await cpQuery(adminClient, "manual_billing_charges", (t) =>
        t
          .update({
            status: "sent",
            sent_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", charge.id)
      );
      charge.status = "sent";
    }
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "control_center.charge.created",
    resourceType: "manual_billing_charges",
    resourceId: charge.id,
    tenantId: charge.tenant_id,
    metadata: {
      paymentIdCode: charge.payment_id_code,
      amountCents: charge.amount_cents,
      paymentMethod: charge.payment_method,
    },
  });

  revalidatePath("/controle");
  return {
    success: true as const,
    charge,
    emailResult,
    copyableText: packet.text,
  };
}

export async function sendManualBillingChargeEmailAction(chargeId: string, overrideEmail?: string) {
  if (!UUID_REGEX.test(chargeId)) {
    return { success: false as const, error: "Cobrança inválida." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const chargeRes = await cpQuery<any>(adminClient, "manual_billing_charges", (t) =>
    t.select("*").eq("id", chargeId).maybeSingle()
  );
  if (!chargeRes.data) return { success: false as const, error: "Cobrança não localizada." };

  const charge = chargeRes.data as ControlCenterChargeRow;
  const targetEmail = (overrideEmail?.trim() || charge.chamber_email).toLowerCase();
  if (!EMAIL_REGEX.test(targetEmail)) {
    return { success: false as const, error: "E-mail destinatário inválido." };
  }

  const [settingsRes, orgRes] = await Promise.all([
    cpQuery<any>(adminClient, "platform_billing_settings", (t) =>
      t.select("*").eq("id", 1).maybeSingle()
    ),
    charge.organization_id
      ? adminClient.from("organizations").select("name").eq("id", charge.organization_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const settings = settingsRes.data || {};
  const packet = buildManualChargeDeliveryPacket({
    paymentIdCode: charge.payment_id_code,
    chamberName: String(orgRes.data?.name || "Câmara Municipal"),
    referenceMonth: charge.reference_month,
    description: charge.description,
    amountCents: charge.amount_cents,
    dueDate: charge.due_date,
    paymentMethod: charge.payment_method,
    beneficiaryName: String(settings.beneficiary_name || "GABINETE 360 TECNOLOGIA"),
    pixKey: settings.pix_key || null,
    pixPayloadEmv: charge.pix_payload_emv,
    boletoDigitableLine: charge.boleto_digitable_line,
    boletoUrl: charge.boleto_url,
    instructions: settings.default_boleto_instructions || null,
  });

  const emailResult = await sendMasterTransactionalEmail({
    to: targetEmail,
    subject: packet.subject,
    html: packet.html,
    text: packet.text,
  });

  if (emailResult.sent) {
    await cpQuery(adminClient, "manual_billing_charges", (t) =>
      t
        .update({
          status: charge.status === "pending" ? "sent" : charge.status,
          sent_at: new Date().toISOString(),
          chamber_email: targetEmail,
          updated_at: new Date().toISOString(),
        })
        .eq("id", charge.id)
    );
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "control_center.charge.emailed",
    resourceType: "manual_billing_charges",
    resourceId: charge.id,
    tenantId: charge.tenant_id,
    metadata: { paymentIdCode: charge.payment_id_code, sent: emailResult.sent },
  });

  revalidatePath("/controle");
  return {
    success: true as const,
    emailResult,
    copyableText: packet.text,
  };
}

export async function confirmManualBillingPaymentByIdAction(
  paymentIdOrCode: string,
  input?: {
    paidNote?: string;
    extendDays?: number;
  }
) {
  const raw = (paymentIdOrCode || "").trim();
  if (!raw) return { success: false as const, error: "Informe o ID do pagamento (ex.: G360-2026-01001)." };

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const upperCode = raw.toUpperCase();

  const chargeRes = await cpQuery<any>(adminClient, "manual_billing_charges", (t) =>
    UUID_REGEX.test(raw)
      ? t.select("*").eq("id", raw).maybeSingle()
      : t.select("*").eq("payment_id_code", upperCode).maybeSingle()
  );

  if (!chargeRes.data) {
    return {
      success: false as const,
      error: `Nenhuma cobrança encontrada com o ID "${raw}".`,
    };
  }

  const charge = chargeRes.data as ControlCenterChargeRow;
  if (charge.status === "paid") {
    return {
      success: false as const,
      error: `A cobrança ${charge.payment_id_code} já está marcada como PAGA em ${charge.paid_at ? new Date(charge.paid_at).toLocaleDateString("pt-BR") : "data anterior"}.`,
    };
  }
  if (charge.status === "cancelled") {
    return {
      success: false as const,
      error: `A cobrança ${charge.payment_id_code} foi cancelada e não pode ser baixada.`,
    };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const extendDays = Math.max(1, Math.min(366, Number(input?.extendDays || 30)));

  const upd = await cpQuery<any>(adminClient, "manual_billing_charges", (t) =>
    t
      .update({
        status: "paid",
        paid_at: nowIso,
        paid_note: input?.paidNote?.trim() || "Baixa manual confirmada no Painel Master.",
        confirmed_by: admin.id,
        updated_at: nowIso,
      })
      .eq("id", charge.id)
      .in("status", ["pending", "sent", "overdue"])
      .select("id")
      .maybeSingle()
  );

  if (upd.error) return { success: false as const, error: upd.error.message };
  if (!upd.data?.id) {
    return {
      success: false as const,
      error: `A cobrança ${charge.payment_id_code} já foi baixada concorrentemente ou não está mais pendente.`,
    };
  }

  let unlockedCount = 0;
  if (charge.auto_activate_on_paid) {
    const subRes = await cpQuery<any>(adminClient, "tenant_subscriptions", (t) =>
      t
        .select("*")
        .eq("tenant_id", charge.tenant_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    );
    const currentEndMs = subRes.data?.ends_at ? new Date(subRes.data.ends_at).getTime() : 0;
    const baseMs = Math.max(now.getTime(), currentEndMs);
    const newEndsAt = new Date(baseMs + extendDays * 24 * 60 * 60 * 1000).toISOString();

    if (subRes.data?.id) {
      await cpQuery(adminClient, "tenant_subscriptions", (t) =>
        t
          .update({
            status: "active",
            ends_at: newEndsAt,
            billing_provider: "manual_master",
            external_billing_ref: charge.payment_id_code,
          })
          .eq("id", subRes.data.id)
      );
    }

    await cpQuery(adminClient, "platform_tenants", (t) =>
      t
        .update({
          status: "active",
          lifecycle_state: "active",
          updated_at: nowIso,
        })
        .eq("id", charge.tenant_id)
    );

    if (charge.organization_id) {
      await syncOrganizationOperationalStatus(adminClient, charge.organization_id, "active");
      unlockedCount += 1;

      const { data: childCabs } = await adminClient
        .from("organizations")
        .select("id")
        .eq("parent_chamber_org_id", charge.organization_id)
        .eq("status", "suspended");
      for (const cab of childCabs ?? []) {
        await syncOrganizationOperationalStatus(adminClient, String(cab.id), "active");
        unlockedCount += 1;
      }
    }
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "control_center.charge.paid_confirmed",
    resourceType: "manual_billing_charges",
    resourceId: charge.id,
    tenantId: charge.tenant_id,
    metadata: {
      paymentIdCode: charge.payment_id_code,
      extendDays,
      unlockedCount,
    },
  });

  revalidatePath("/controle");
  revalidatePath("/clientes");
  revalidatePath("/organizacoes");
  return {
    success: true as const,
    paymentIdCode: charge.payment_id_code,
    unlockedCount,
  };
}

export async function updateManualChargeStatusAction(
  chargeId: string,
  nextStatus: "overdue" | "cancelled"
) {
  if (!UUID_REGEX.test(chargeId)) return { success: false as const, error: "Cobrança inválida." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const upd = await cpQuery(auth.ctx.adminClient, "manual_billing_charges", (t) =>
    t
      .update({
        status: nextStatus,
        updated_at: new Date().toISOString(),
      })
      .eq("id", chargeId)
  );
  if (upd.error) return { success: false as const, error: upd.error.message };

  await logPlatformAuditEvent({
    actorAdminId: auth.ctx.admin.id,
    action: "control_center.charge.status_changed",
    resourceType: "manual_billing_charges",
    resourceId: chargeId,
    metadata: { nextStatus },
  });

  revalidatePath("/controle");
  return { success: true as const };
}
