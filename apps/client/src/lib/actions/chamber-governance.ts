"use server";

import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { createClient } from "../supabase/server";
import type {
  ChamberCouncilor,
  ChamberGovernanceContext,
  ChamberLegislature,
  ChamberMandateStatus,
  ChamberMesaRole,
  ChamberMesaTerm,
  ChamberMesaTermStatus,
} from "@gabinete360/types";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

export async function getChamberGovernanceOverviewAction(organizationId: string): Promise<{
  success: boolean;
  error?: string;
  context?: ChamberGovernanceContext;
  legislatures?: ChamberLegislature[];
  councilors?: ChamberCouncilor[];
  mesaTerms?: ChamberMesaTerm[];
  linkedCabinets?: Array<{
    id: string;
    name: string;
    slug: string;
    parliamentarian_name: string | null;
    status: string;
  }>;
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
      mesaTerms: [],
      linkedCabinets: [],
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
      .order("starts_on", { ascending: false }),
    reader
      .from("chamber_councilors")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .order("seat_number", { ascending: true, nullsFirst: false })
      .order("parliamentary_name", { ascending: true }),
    reader
      .from("chamber_mesa_terms")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .order("starts_on", { ascending: false }),
    reader
      .from("organizations")
      .select("id, name, slug, parliamentarian_name, status")
      .eq("parent_chamber_org_id", chamberId)
      .order("name", { ascending: true }),
  ]);

  return {
    success: true,
    context,
    legislatures: (legRes.data ?? []) as ChamberLegislature[],
    councilors: (councilorsRes.data ?? []) as ChamberCouncilor[],
    mesaTerms: (mesaRes.data ?? []) as ChamberMesaTerm[],
    linkedCabinets: (cabinetsRes.data ?? []) as Array<{
      id: string;
      name: string;
      slug: string;
      parliamentarian_name: string | null;
      status: string;
    }>,
  };
}

export async function registerChamberCouncilorAction(
  organizationId: string,
  input: {
    legislatureId?: string;
    fullName: string;
    parliamentaryName: string;
    party?: string;
    seatNumber?: number | null;
    birthDate?: string | null;
    mandateStatus?: ChamberMandateStatus;
    isVotingActive?: boolean;
    email?: string;
    password?: string;
    cabinetOrganizationId?: string | null;
  }
) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false, error: "Organização inválida." };
  }
  const fullName = input.fullName.trim();
  const parliamentaryName = input.parliamentaryName.trim();
  if (fullName.length < 3 || parliamentaryName.length < 2) {
    return { success: false, error: "Informe o nome completo e o nome parlamentar do vereador." };
  }

  const supabase = await createClient();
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

  let resolvedUserId: string | null = null;
  const cleanEmail = input.email?.trim().toLowerCase() || "";
  if (cleanEmail) {
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return { success: false, error: "E-mail do vereador inválido." };
    }
    const usersList = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const existingUser = usersList.data?.users?.find(
      (u) => (u.email || "").toLowerCase() === cleanEmail
    );
    if (existingUser?.id) {
      resolvedUserId = existingUser.id;
    } else if (input.password && input.password.trim().length >= 8) {
      const created = await adminClient.auth.admin.createUser({
        email: cleanEmail,
        password: input.password.trim(),
        email_confirm: true,
        user_metadata: {
          display_name: parliamentaryName,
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
    } else {
      const invited = await adminClient.auth.admin.inviteUserByEmail(cleanEmail, {
        data: {
          display_name: parliamentaryName,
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
    }

    if (resolvedUserId) {
      await adminClient.from("profiles").upsert({
        user_id: resolvedUserId,
        display_name: `${fullName} (${parliamentaryName})`,
        institutional_role: "Vereador (2025–2028)",
        updated_at: new Date().toISOString(),
      });
      await adminClient.from("memberships").upsert(
        {
          organization_id: chamberId,
          user_id: resolvedUserId,
          role: "councilor",
          status: input.password && input.password.trim().length >= 8 ? "active" : "invited",
          joined_at: new Date().toISOString(),
        },
        { onConflict: "organization_id,user_id" }
      );
    }
  }

  const cleanSeat =
    input.seatNumber && Number.isFinite(input.seatNumber) && input.seatNumber > 0
      ? Number(input.seatNumber)
      : null;

  const { data: inserted, error: insErr } = await adminClient
    .from("chamber_councilors")
    .insert({
      chamber_organization_id: chamberId,
      legislature_id: targetLegislatureId,
      cabinet_organization_id: input.cabinetOrganizationId || null,
      user_id: resolvedUserId,
      seat_number: cleanSeat,
      full_name: fullName,
      parliamentary_name: parliamentaryName,
      party: input.party?.trim() || null,
      birth_date: input.birthDate || null,
      mandate_status: input.mandateStatus || "titular",
      is_voting_active: input.isVotingActive ?? true,
      joined_on: ctx.legislature?.starts_on || "2025-01-01",
    })
    .select("*")
    .single();

  if (insErr) {
    return { success: false, error: insErr.message };
  }

  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo");
  return { success: true, data: inserted as ChamberCouncilor };
}

export async function updateChamberCouncilorAction(
  organizationId: string,
  councilorId: string,
  input: {
    seatNumber?: number | null;
    party?: string | null;
    birthDate?: string | null;
    mandateStatus?: ChamberMandateStatus;
    isVotingActive?: boolean;
  }
) {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(councilorId)) {
    return { success: false, error: "Identificador inválido." };
  }

  const supabase = await createClient();
  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Permissão insuficiente na Câmara Municipal." };
  }

  const { error } = await supabase
    .from("chamber_councilors")
    .update({
      ...(input.seatNumber !== undefined ? { seat_number: input.seatNumber } : {}),
      ...(input.party !== undefined ? { party: input.party?.trim() || null } : {}),
      ...(input.birthDate !== undefined ? { birth_date: input.birthDate || null } : {}),
      ...(input.mandateStatus !== undefined ? { mandate_status: input.mandateStatus } : {}),
      ...(input.isVotingActive !== undefined ? { is_voting_active: input.isVotingActive } : {}),
    })
    .eq("id", councilorId)
    .eq("chamber_organization_id", ctx.chamber.id);

  if (error) return { success: false, error: error.message };
  revalidatePath("/legislativo/vereadores");
  return { success: true };
}

export async function upsertChamberMesaTermAction(
  organizationId: string,
  input: {
    legislatureId: string;
    councilorId: string;
    biennium: "2025-2026" | "2027-2028";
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

  const supabase = await createClient();
  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.chamber?.id || !ctx.caller_can_manage_chamber) {
    return { success: false, error: "Apenas a Presidência/Secretaria autorizada pode editar a Mesa Diretora." };
  }

  // Validação regimental: vedada recondução ao mesmo cargo no biênio subsequente (LOM Art. 28 / RI Art. 78)
  if (input.biennium === "2027-2028") {
    const { data: prevSameRole } = await supabase
      .from("chamber_mesa_terms")
      .select("councilor_id")
      .eq("legislature_id", input.legislatureId)
      .eq("biennium", "2025-2026")
      .eq("mesa_role", input.mesaRole)
      .maybeSingle();

    if (prevSameRole?.councilor_id === input.councilorId) {
      return {
        success: false,
        error:
          "Bloqueio regimental (LOM Art. 28 / RI Art. 78): vedada a reeleição para o mesmo cargo da Mesa Diretora no biênio subsequente.",
      };
    }
  }

  const { data, error } = await supabase
    .from("chamber_mesa_terms")
    .upsert(
      {
        chamber_organization_id: ctx.chamber.id,
        legislature_id: input.legislatureId,
        councilor_id: input.councilorId,
        biennium: input.biennium,
        mesa_role: input.mesaRole,
        starts_on: input.startsOn,
        ends_on: input.endsOn,
        status: input.status,
        commands_full_structure: input.mesaRole === "presidente",
        notes: input.notes?.trim() || null,
      },
      { onConflict: "legislature_id,biennium,mesa_role" }
    )
    .select("*")
    .single();

  if (error) return { success: false, error: error.message };
  revalidatePath("/legislativo/vereadores");
  return { success: true, data: data as ChamberMesaTerm };
}
