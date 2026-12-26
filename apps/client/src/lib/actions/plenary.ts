"use server";

import crypto from "crypto";
import { headers } from "next/headers";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { createClient } from "../supabase/server";
import { requireModuleEnabled } from "../tenant/entitlements";
import { recordLegislativeHistory } from "../legislative/history";
import {
  generateAndPersistSessionReport,
  type SessionOfficialReportPayload,
} from "../legislative/session-report";
import type {
  ChamberCouncilor,
  ChamberCouncilorPresence,
  ChamberGovernanceConfig,
  ChamberGovernanceContext,
  ChamberLegislature,
  ChamberMesaRole,
  ChamberMesaTerm,
  LegislativeHistoryEvent,
  NormNode,
  PlenaryAgendaItem,
  PlenaryAgendaItemKind,
  PlenaryAttendance,
  PlenaryAttendanceStatus,
  PlenaryCommissionOpinion,
  PlenaryDiscussionNote,
  PlenaryDiscussionNoteType,
  PlenaryDisplayMode,
  PlenaryDisplayPreset,
  PlenaryElectionConfig,
  PlenaryMesaCandidate,
  PlenaryPanelConfig,
  PlenaryPanelLayout,
  PlenaryPrePosseCheck,
  PlenarySecretReceipt,
  PlenarySession,
  PlenarySessionPhase,
  PlenarySessionStatus,
  PlenarySessionType,
  PlenarySpeaker,
  PlenarySpeechKind,
  PlenaryVote,
  PlenaryVoteChoice,
  PlenaryVotingMode,
  QuorumRule,
} from "@gabinete360/types";
import {
  MESA_ROLE_LABELS,
  PLENARY_SPEECH_PRESETS,
  evaluatePlenaryVoteOutcome,
  getMesaRoleLabel,
  getQuorumThresholds,
  parseTermPeriodBounds,
  resolveChamberMesaRoles,
  resolveMesaAgeTiebreak,
  sortCouncilorsForSeats,
  validateExtraordinaryConvocation,
} from "../legislative/plenary-rules";
import {
  normalizePanelConfig,
  sanitizeBroadcastUrl,
} from "../legislative/plenary-led-utils";
import {
  plenaryAgendaItemEditSchema,
  plenaryAgendaItemSchema,
  plenaryAttendanceInputSchema,
  plenaryDiscussionNoteSchema,
  plenaryDisplayPresetSchema,
  plenarySessionCreateSchema,
  plenarySessionEditSchema,
  plenarySpeakerInputSchema,
  plenaryVoteInputSchema,
} from "../validation/schemas";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

async function getRequestAuditMeta(): Promise<{ ip: string | null; deviceLabel: string }> {
  try {
    const hdrs = await headers();
    const rawIp =
      hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      hdrs.get("x-real-ip")?.trim() ||
      null;
    const ua = (hdrs.get("user-agent") || "").toLowerCase();
    const deviceLabel = /iphone|android.*mobile|mobile/.test(ua)
      ? "Smartphone (Celular)"
      : /ipad|tablet|android/.test(ua)
        ? "Tablet"
        : "Desktop / Terminal";
    return { ip: rawIp, deviceLabel };
  } catch {
    return { ip: null, deviceLabel: "Terminal" };
  }
}

export async function getCurrentNetworkIpAction(): Promise<{ success: boolean; ip?: string | null }> {
  const { ip } = await getRequestAuditMeta();
  return { success: true, ip };
}

async function broadcastPlenaryEvent(sessionId: string, reason: string, chamberOrgId?: string | null) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return;
  const messages: Array<{ topic: string; event: string; payload: Record<string, unknown> }> = [
    {
      topic: `plenary:${sessionId}`,
      event: "sync",
      payload: { reason, ts: Date.now() },
    },
  ];
  if (chamberOrgId) {
    messages.push({
      topic: `plenary-chamber:${chamberOrgId}`,
      event: "sync",
      payload: { sessionId, reason, ts: Date.now() },
    });
  }
  try {
    await fetch(`${url.replace(/\/+$/, "")}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({ messages }),
    });
  } catch {
    // Não interrompe fluxo operacional se broadcast HTTP oscilar; Postgres Changes e client fallback garantem entrega
  }
}

async function requireChamberControlForSession(sessionId: string) {
  if (!UUID_REGEX.test(sessionId)) {
    throw new Error("Sessão plenária inválida.");
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Usuário não autenticado.");

  const admin = getAdminSupabase();
  if (!admin) throw new Error("Service role indisponível.");

  const { data: sessionRow, error: sessErr } = await admin
    .from("plenary_sessions")
    .select("*")
    .eq("id", sessionId)
    .maybeSingle();

  if (sessErr || !sessionRow) {
    throw new Error("Sessão plenária não encontrada.");
  }

  const chamberOrgId = sessionRow.chamber_organization_id as string;
  const modCheck = await requireModuleEnabled(chamberOrgId, "legislative");
  if (!modCheck.ok) {
    throw new Error(modCheck.error);
  }

  const { data: canControl } = await supabase.rpc("can_control_chamber_plenary", {
    p_chamber_org_id: chamberOrgId,
    p_user_id: user.id,
  });

  if (!canControl) {
    throw new Error("Apenas a Presidência ativa ou Secretaria/Operador do Plenário pode comandar a sessão.");
  }

  return { user, admin, supabase, session: sessionRow as PlenarySession };
}

export async function listPlenarySessionsAction(
  organizationId: string,
  options?: {
    page?: number;
    pageSize?: number;
    itemsPage?: number;
    itemsPageSize?: number;
  }
): Promise<{
  success: boolean;
  error?: string;
  context?: ChamberGovernanceContext;
  chamberSlug?: string;
  sessions?: PlenarySession[];
  archivedSessions?: PlenarySession[];
  sessionsTotal?: number;
  councilors?: ChamberCouncilor[];
  legislature?: ChamberGovernanceContext["legislature"];
  mesaTerms?: ChamberMesaTerm[];
  displayPresets?: PlenaryDisplayPreset[];
  onlinePresences?: ChamberCouncilorPresence[];
  itemsTotal?: number;
  legislativeItems?: Array<{
    id: string;
    number: string;
    year: number;
    title: string;
    summary: string;
    type: string;
    quorum_rule: string | null;
    turns_required: number | null;
    authorship: string | null;
    author_councilor_id: string | null;
    content: string | null;
    ai_summary: string | null;
    status: string;
  }>;
}> {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false, error: "Organização inválida." };
  }

  const sessionsPage = Math.max(1, options?.page ?? 1);
  const sessionsPageSize = Math.min(Math.max(1, options?.pageSize ?? 50), 100);
  const sessionsFrom = (sessionsPage - 1) * sessionsPageSize;
  const sessionsTo = sessionsFrom + sessionsPageSize - 1;

  const itemsPage = Math.max(1, options?.itemsPage ?? 1);
  const itemsPageSize = Math.min(Math.max(1, options?.itemsPageSize ?? 80), 200);
  const itemsFrom = (itemsPage - 1) * itemsPageSize;
  const itemsTo = itemsFrom + itemsPageSize - 1;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const { data: ctxData, error: ctxErr } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const context = ctxData as ChamberGovernanceContext | null;
  if (ctxErr || !context?.authorized) {
    return { success: false, error: ctxErr?.message || "Sem permissão para acessar o Plenário." };
  }
  if (!context.has_chamber || !context.chamber?.id) {
    return {
      success: true,
      context,
      sessions: [],
      sessionsTotal: 0,
      councilors: [],
      legislature: null,
      mesaTerms: [],
      onlinePresences: [],
      legislativeItems: [],
      itemsTotal: 0,
    };
  }

  const chamberId = context.chamber.id;
  const admin = getAdminSupabase() ?? supabase;

  const [sessRes, archivedSessRes, councilorsRes, mesaRes, orgRes, itemsRes, presetsRes, presenceRes] = await Promise.all([
    admin
      .from("plenary_sessions")
      .select("*", { count: "exact" })
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .order("scheduled_for", { ascending: false })
      .range(sessionsFrom, sessionsTo),
    admin
      .from("plenary_sessions")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false })
      .limit(25),
    admin
      .from("chamber_councilors")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null),
    admin
      .from("chamber_mesa_terms")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .order("starts_on", { ascending: false }),
    admin
      .from("organizations")
      .select("slug")
      .eq("id", chamberId)
      .maybeSingle(),
    admin
      .from("legislative_items")
      .select(
        "id, number, year, title, summary, type, quorum_rule, turns_required, authorship, author_councilor_id, content, ai_summary, status",
        { count: "exact" }
      )
      .or(`organization_id.eq.${chamberId},chamber_organization_id.eq.${chamberId}`)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .range(itemsFrom, itemsTo),
    admin
      .from("plenary_display_presets")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false }),
    admin
      .from("chamber_councilor_presence")
      .select("*")
      .eq("chamber_organization_id", chamberId),
  ]);

  return {
    success: true,
    context,
    chamberSlug: (orgRes.data?.slug as string | undefined) || context.chamber.slug,
    sessions: (sessRes.data ?? []) as PlenarySession[],
    archivedSessions: (archivedSessRes.data ?? []) as PlenarySession[],
    sessionsTotal: sessRes.count ?? (sessRes.data?.length ?? 0),
    councilors: sortCouncilorsForSeats((councilorsRes.data ?? []) as ChamberCouncilor[]),
    legislature: context.legislature ?? null,
    mesaTerms: (mesaRes.data ?? []) as ChamberMesaTerm[],
    displayPresets: (presetsRes.data ?? []) as PlenaryDisplayPreset[],
    onlinePresences: (presenceRes.data ?? []) as ChamberCouncilorPresence[],
    itemsTotal: itemsRes.count ?? (itemsRes.data?.length ?? 0),
    legislativeItems: (itemsRes.data ?? []) as Array<{
      id: string;
      number: string;
      year: number;
      title: string;
      summary: string;
      type: string;
      quorum_rule: string | null;
      turns_required: number | null;
      authorship: string | null;
      author_councilor_id: string | null;
      content: string | null;
      ai_summary: string | null;
      status: string;
    }>,
  };
}

export async function createPlenarySessionAction(
  organizationId: string,
  input: {
    sessionType: PlenarySessionType;
    sessionNumber: number;
    sessionYear: number;
    title: string;
    scheduledFor: string;
    convocationNoticeDate?: string;
    convocationSource?: "regimental" | "prefeito" | "presidente" | "terco_vereadores";
    convocationMeetingLimit?: number;
    includeVice2?: boolean;
    targetBiennium?: string;
    notes?: string;
    initialAgendaItemIds?: string[];
    presetId?: string | null;
  }
) {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false, error: "Organização inválida." };
  }

  const parsedSession = plenarySessionCreateSchema.safeParse(input);
  if (!parsedSession.success) {
    return { success: false, error: parsedSession.error.issues[0]?.message || "Dados da sessão inválidos." };
  }
  const clean = parsedSession.data;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.has_chamber || !ctx.chamber?.id) {
    return { success: false, error: "Câmara Municipal vinculada não localizada." };
  }

  const chamberId = ctx.chamber.id;
  const modCheck = await requireModuleEnabled(chamberId, "legislative");
  if (!modCheck.ok) {
    return { success: false, error: modCheck.error };
  }

  const { data: canControl } = await supabase.rpc("can_control_chamber_plenary", {
    p_chamber_org_id: chamberId,
    p_user_id: user.id,
  });
  if (!canControl) {
    return { success: false, error: "Apenas a Presidência ou Secretaria Legislativa pode criar sessões plenárias." };
  }

  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const legislatureId = ctx.legislature?.id;
  if (!legislatureId) {
    return { success: false, error: "Nenhuma legislatura ativa encontrada para esta Câmara." };
  }

  const title = clean.title;

  let regimentalWarning: string | null = null;
  if (clean.sessionType === "extraordinaria") {
    const check = validateExtraordinaryConvocation(clean.convocationNoticeDate ?? undefined, clean.scheduledFor);
    regimentalWarning = check.warning;
  }

  const isElection = input.sessionType === "eleicao_mesa" || input.sessionType === "preparatoria_posse";
  const isSecret = input.sessionType === "secreta";
  const initialPhase: PlenarySessionPhase = isElection ? "eleicao_mesa" : "pequeno_expediente";
  const initialDisplayMode: PlenaryDisplayMode = isSecret
    ? "secreta"
    : isElection
      ? "eleicao_mesa"
      : "pauta";

  const activePresidentId = ctx.active_president?.councilor_id || null;

  const resolvedRoles = resolveChamberMesaRoles(
    ctx.governance_config,
    input.includeVice2
  );
  const enabledRoleKeys = resolvedRoles.map((r) => r.key);
  const absVotesNeeded = getQuorumThresholds(ctx.legislature?.total_seats ?? 15).absoluteMajority;

  let panelLayout: PlenaryPanelLayout = "classico";
  let panelConfig: Record<string, unknown> = {};
  if (clean.presetId && UUID_REGEX.test(clean.presetId)) {
    const { data: presetRow } = await admin
      .from("plenary_display_presets")
      .select("panel_layout, panel_config")
      .eq("id", clean.presetId)
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .maybeSingle();
    if (presetRow) {
      panelLayout = presetRow.panel_layout === "led_almg" ? "led_almg" : "classico";
      panelConfig = normalizePanelConfig((presetRow.panel_config as PlenaryPanelConfig) || {});
    }
  } else {
    const { data: defaultPreset } = await admin
      .from("plenary_display_presets")
      .select("panel_layout, panel_config")
      .eq("chamber_organization_id", chamberId)
      .eq("is_default", true)
      .is("deleted_at", null)
      .limit(1)
      .maybeSingle();
    if (defaultPreset) {
      panelLayout = defaultPreset.panel_layout === "led_almg" ? "led_almg" : "classico";
      panelConfig = normalizePanelConfig((defaultPreset.panel_config as PlenaryPanelConfig) || {});
    }
  }

  const { data: created, error: createErr } = await admin
    .from("plenary_sessions")
    .insert({
      chamber_organization_id: chamberId,
      legislature_id: legislatureId,
      session_type: input.sessionType,
      session_number: Number(input.sessionNumber),
      session_year: Number(input.sessionYear),
      title,
      status: "scheduled",
      current_phase: initialPhase,
      is_secret_session: isSecret,
      scheduled_for: input.scheduledFor || new Date().toISOString(),
      convocation_notice_date: input.convocationNoticeDate || null,
      convocation_source: input.convocationSource || (input.sessionType === "extraordinaria" ? "presidente" : "regimental"),
      convocation_meeting_limit:
        input.sessionType === "extraordinaria" ? input.convocationMeetingLimit || 6 : null,
      display_mode: initialDisplayMode,
      panel_layout: panelLayout,
      panel_config: panelConfig,
      presiding_councilor_id: activePresidentId,
      election_config: isElection
        ? {
            target_biennium: input.targetBiennium || "2027-2028",
            include_vice_2: enabledRoleKeys.includes("vice_presidente_2"),
            enabled_roles: enabledRoleKeys,
            pre_posse_checks: {},
          }
        : {},
      notes: input.notes?.trim() || null,
      created_by: user.id,
      updated_by: user.id,
    })
    .select("*")
    .single();

  if (createErr || !created) {
    return {
      success: false,
      error: createErr?.message || "Erro ao criar sessão plenária.",
    };
  }

  // Semeia presença inicial para todos os vereadores ativos da legislatura
  const { data: councilors } = await admin
    .from("chamber_councilors")
    .select("id")
    .eq("chamber_organization_id", chamberId)
    .eq("legislature_id", legislatureId)
    .eq("is_voting_active", true)
    .is("deleted_at", null);

  if (councilors && councilors.length > 0) {
    await admin.from("plenary_attendance").insert(
      councilors.map((c) => ({
        session_id: created.id,
        chamber_organization_id: chamberId,
        councilor_id: c.id,
        status: "ausente",
      }))
    );
  }

  // Semeia pauta oficial dos cargos ativos configurados para a Câmara
  if (isElection) {
    const { data: seededItems } = await admin
      .from("plenary_agenda_items")
      .insert(
        resolvedRoles.map((roleCfg, idx) => ({
          session_id: created.id,
          chamber_organization_id: chamberId,
          order_index: idx + 1,
          phase: "eleicao_mesa",
          item_kind: "eleicao_cargo",
          code_label: `Eleição — ${roleCfg.label}`,
          title: `Eleição para ${roleCfg.label} (${input.targetBiennium || "2027-2028"})`,
          summary: `Escrutínio secreto cargo a cargo: 1º Escrutínio exige Maioria Absoluta (${absVotesNeeded} votos); eventual 2º Escrutínio disputa os 2 mais votados por Maioria Simples, desempatando pelo vereador mais idoso.`,
          quorum_rule: "maioria_absoluta",
          voting_mode: "secreta",
          turn_number: 1,
          voting_status: "pending",
        }))
      )
      .select("id, order_index");

    if (seededItems && seededItems[0]?.id) {
      await admin
        .from("plenary_sessions")
        .update({ active_agenda_item_id: seededItems[0].id })
        .eq("id", created.id);
    }
  } else if (clean.initialAgendaItemIds && clean.initialAgendaItemIds.length > 0) {
    const { data: legRows } = await admin
      .from("legislative_items")
      .select("id, number, year, title, summary, type, quorum_rule, authorship, author_councilor_id, content")
      .in("id", clean.initialAgendaItemIds)
      .or(`organization_id.eq.${chamberId},chamber_organization_id.eq.${chamberId}`)
      .is("deleted_at", null);

    const byId = new Map((legRows ?? []).map((r: any) => [String(r.id), r]));
    const inserts = clean.initialAgendaItemIds
      .map((lid) => byId.get(lid))
      .filter(Boolean)
      .map((r: any, idx: number) => ({
        session_id: created.id,
        chamber_organization_id: chamberId,
        legislative_item_id: r.id,
        order_index: idx + 1,
        phase: "ordem_do_dia",
        item_kind: r.type === "veto_message" ? "veto" : "propositura",
        code_label: `${String(r.type || "MAT").toUpperCase()} nº ${r.number}/${r.year}`,
        title: r.title,
        summary: r.summary || "",
        author_name: r.authorship || null,
        author_councilor_id: r.author_councilor_id || null,
        proposed_text: r.content || null,
        quorum_rule: r.quorum_rule || "maioria_simples",
        voting_mode: "nominal",
        turn_number: 1,
        voting_status: "pending",
      }));

    if (inserts.length > 0) {
      const { data: seededAgenda } = await admin
        .from("plenary_agenda_items")
        .insert(inserts)
        .select("id");
      if (seededAgenda && seededAgenda[0]?.id) {
        await admin
          .from("plenary_sessions")
          .update({ active_agenda_item_id: seededAgenda[0].id })
          .eq("id", created.id);
      }
    }
  }

  const { ip } = await getRequestAuditMeta();
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    sessionId: created.id,
    entityType: "plenary_session",
    entityId: created.id,
    entityLabel: `${clean.title} (${clean.sessionNumber}/${clean.sessionYear})`,
    action: "created",
    summary: `Sessão plenária criada: ${clean.title}`,
    afterSnapshot: {
      session_type: clean.sessionType,
      session_number: clean.sessionNumber,
      session_year: clean.sessionYear,
      scheduled_for: clean.scheduledFor,
      notes: clean.notes || null,
      initial_items_count: clean.initialAgendaItemIds?.length ?? 0,
    },
    actorUserId: user.id,
    actorIp: ip,
  });

  revalidatePath("/legislativo/plenario");
  revalidatePath("/legislativo/historico");
  return {
    success: true,
    session: created as PlenarySession,
    warning: regimentalWarning,
  };
}

export async function editPlenarySessionAction(
  sessionId: string,
  input: {
    sessionType?: PlenarySessionType;
    sessionNumber?: number;
    sessionYear?: number;
    title?: string;
    scheduledFor?: string;
    convocationNoticeDate?: string | null;
    convocationSource?: "regimental" | "prefeito" | "presidente" | "terco_vereadores" | null;
    convocationMeetingLimit?: number | null;
    presidingCouncilorId?: string | null;
    notes?: string | null;
    sessionSummary?: string | null;
    approvedDecisionsSummary?: string | null;
  }
) {
  try {
    const parsed = plenarySessionEditSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message || "Dados inválidos para edição da sessão." };
    }
    const clean = parsed.data;
    const { user, admin, session } = await requireChamberControlForSession(sessionId);

    const patch: Record<string, unknown> = { updated_by: user.id };
    if (clean.title !== undefined) patch.title = clean.title;
    if (clean.sessionType !== undefined) patch.session_type = clean.sessionType;
    if (clean.sessionNumber !== undefined) patch.session_number = clean.sessionNumber;
    if (clean.sessionYear !== undefined) patch.session_year = clean.sessionYear;
    if (clean.scheduledFor !== undefined) patch.scheduled_for = clean.scheduledFor;
    if (clean.convocationNoticeDate !== undefined) {
      patch.convocation_notice_date = clean.convocationNoticeDate || null;
    }
    if (clean.convocationSource !== undefined) patch.convocation_source = clean.convocationSource || null;
    if (clean.convocationMeetingLimit !== undefined) {
      patch.convocation_meeting_limit = clean.convocationMeetingLimit ?? null;
    }
    if (clean.presidingCouncilorId !== undefined) {
      patch.presiding_councilor_id = clean.presidingCouncilorId || null;
    }
    if (clean.notes !== undefined) patch.notes = clean.notes?.trim() || null;
    if (clean.sessionSummary !== undefined) patch.session_summary = clean.sessionSummary?.trim() || null;
    if (clean.approvedDecisionsSummary !== undefined) {
      patch.approved_decisions_summary = clean.approvedDecisionsSummary?.trim() || null;
    }

    const { data: updated, error } = await admin
      .from("plenary_sessions")
      .update(patch)
      .eq("id", sessionId)
      .select("*")
      .single();

    if (error || !updated) {
      return { success: false, error: error?.message || "Não foi possível atualizar a sessão." };
    }

    const { ip } = await getRequestAuditMeta();
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_session",
      entityId: sessionId,
      entityLabel: `${updated.title} (${updated.session_number}/${updated.session_year})`,
      action: "updated",
      summary: `Dados da sessão editados (${updated.title}).`,
      beforeSnapshot: {
        title: session.title,
        session_type: session.session_type,
        session_number: session.session_number,
        session_year: session.session_year,
        scheduled_for: session.scheduled_for,
        notes: session.notes ?? null,
      },
      afterSnapshot: patch,
      actorUserId: user.id,
      actorIp: ip,
    });

    await broadcastPlenaryEvent(sessionId, "session_metadata_updated");
    revalidatePath("/legislativo/plenario");
    revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
    revalidatePath("/legislativo/historico");
    return { success: true, session: updated as PlenarySession };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao editar sessão." };
  }
}

export async function deleteOrCancelPlenarySessionAction(
  sessionId: string,
  mode: "cancel" | "soft_delete",
  reason?: string
) {
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);
    const reasonText = reason?.trim() || (mode === "cancel" ? "Sessão cancelada pela Mesa Diretora." : "Sessão enviada à lixeira/arquivo.");

    const { ip } = await getRequestAuditMeta();

    if (mode === "cancel") {
      const { error } = await admin
        .from("plenary_sessions")
        .update({
          status: "cancelled",
          timer_running: false,
          timer_started_at: null,
          delete_reason: reasonText,
          updated_by: user.id,
        })
        .eq("id", sessionId);
      if (error) return { success: false, error: error.message };

      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId,
        entityType: "plenary_session",
        entityId: sessionId,
        entityLabel: `${session.title} (${session.session_number}/${session.session_year})`,
        action: "cancelled",
        summary: `Sessão cancelada com preservação em histórico: ${session.title}`,
        reason: reasonText,
        beforeSnapshot: { status: session.status },
        afterSnapshot: { status: "cancelled" },
        actorUserId: user.id,
        actorIp: ip,
      });
    } else {
      const nowIso = new Date().toISOString();
      const { error } = await admin
        .from("plenary_sessions")
        .update({
          deleted_at: nowIso,
          deleted_by: user.id,
          delete_reason: reasonText,
          timer_running: false,
          timer_started_at: null,
          updated_by: user.id,
        })
        .eq("id", sessionId);
      if (error) return { success: false, error: error.message };

      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId,
        entityType: "plenary_session",
        entityId: sessionId,
        entityLabel: `${session.title} (${session.session_number}/${session.session_year})`,
        action: "soft_deleted",
        summary: `Sessão removida para o Arquivo/Lixeira (recuperável): ${session.title}`,
        reason: reasonText,
        beforeSnapshot: { status: session.status, deleted_at: null },
        afterSnapshot: { deleted_at: nowIso },
        actorUserId: user.id,
        actorIp: ip,
      });
    }

    await broadcastPlenaryEvent(sessionId, "session_removed_or_cancelled");
    revalidatePath("/legislativo/plenario");
    revalidatePath("/legislativo/historico");
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao cancelar/excluir sessão." };
  }
}

export async function saveSessionMemorySummaryAction(
  sessionId: string,
  input: {
    sessionSummary?: string | null;
    approvedDecisionsSummary?: string | null;
  }
) {
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);

    const [attRes, agRes, notesRes, spkRes] = await Promise.all([
      admin.from("plenary_attendance").select("councilor_id, status").eq("session_id", sessionId),
      admin.from("plenary_agenda_items").select("id, code_label, title, voting_status, votes_yes, votes_no, votes_abstain, discussion_summary, approved_amendments_summary, deliberation_outcome_text, result_notes").eq("session_id", sessionId).is("deleted_at", null).order("order_index"),
      admin.from("plenary_discussion_notes").select("id, note_type, speaker_name, title, content, is_approved_resolution, created_at").eq("session_id", sessionId).is("deleted_at", null).order("created_at"),
      admin.from("plenary_speakers").select("id, speaker_name, speech_kind, topic, speech_summary, status").eq("session_id", sessionId).is("deleted_at", null).order("order_index"),
    ]);

    const finalReport = {
      captured_at: new Date().toISOString(),
      attendance_present: (attRes.data ?? []).filter((a: any) => a.status === "presente").length,
      agenda_items: agRes.data ?? [],
      discussion_notes: notesRes.data ?? [],
      speakers: spkRes.data ?? [],
    };

    const { error } = await admin
      .from("plenary_sessions")
      .update({
        session_summary: input.sessionSummary?.trim() || null,
        approved_decisions_summary: input.approvedDecisionsSummary?.trim() || null,
        final_report_json: finalReport,
        updated_by: user.id,
      })
      .eq("id", sessionId);

    if (error) return { success: false, error: error.message };

    const { ip } = await getRequestAuditMeta();
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_session",
      entityId: sessionId,
      entityLabel: session.title,
      action: "discussion_recorded",
      summary: `Memória consolidada e resumo de discussões/aprovações salvos para ${session.title}.`,
      afterSnapshot: {
        session_summary: input.sessionSummary?.trim() || null,
        approved_decisions_summary: input.approvedDecisionsSummary?.trim() || null,
      },
      actorUserId: user.id,
      actorIp: ip,
    });

    revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
    revalidatePath("/legislativo/historico");
    await broadcastPlenaryEvent(sessionId, "session_memory_saved", session.chamber_organization_id);
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao salvar memória da sessão." };
  }
}

export async function getPlenarySessionBundleAction(sessionId: string): Promise<{
  success: boolean;
  error?: string;
  session?: PlenarySession;
  chamber?: { id: string; name: string; slug: string };
  legislature?: ChamberLegislature | null;
  governanceConfig?: ChamberGovernanceConfig | null;
  councilors?: ChamberCouncilor[];
  myCouncilor?: ChamberCouncilor | null;
  callerCanControl?: boolean;
  attendance?: PlenaryAttendance[];
  agendaItems?: PlenaryAgendaItem[];
  votes?: PlenaryVote[];
  secretReceipts?: PlenarySecretReceipt[];
  speakers?: PlenarySpeaker[];
  mesaCandidates?: PlenaryMesaCandidate[];
  mesaTerms?: ChamberMesaTerm[];
  projectedNormNode?: NormNode | null;
  discussionNotes?: PlenaryDiscussionNote[];
  displayPresets?: PlenaryDisplayPreset[];
  onlinePresences?: ChamberCouncilorPresence[];
  historyEvents?: LegislativeHistoryEvent[];
}> {
  if (!UUID_REGEX.test(sessionId)) {
    return { success: false, error: "Identificador de sessão inválido." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const admin = getAdminSupabase() ?? supabase;
  const { data: sessionRow, error: sessErr } = await admin
    .from("plenary_sessions")
    .select("*")
    .eq("id", sessionId)
    .maybeSingle();

  if (sessErr || !sessionRow) {
    return { success: false, error: "Sessão plenária não encontrada." };
  }

  const chamberOrgId = sessionRow.chamber_organization_id as string;
  const [{ data: canAccess }, { data: canControl }] = await Promise.all([
    supabase.rpc("can_access_chamber_plenary", { p_chamber_org_id: chamberOrgId, p_user_id: user.id }),
    supabase.rpc("can_control_chamber_plenary", { p_chamber_org_id: chamberOrgId, p_user_id: user.id }),
  ]);

  if (!canAccess) {
    return { success: false, error: "Acesso negado ao Plenário desta Câmara Municipal." };
  }

  const [
    orgRes,
    legRes,
    govCfgRes,
    councilorsRes,
    attRes,
    agendaRes,
    votesRes,
    receiptsRes,
    speakersRes,
    candidatesRes,
    mesaTermsRes,
    normRes,
    notesRes,
    presetsRes,
    histRes,
    presenceRes,
  ] = await Promise.all([
    admin.from("organizations").select("id, name, slug").eq("id", chamberOrgId).maybeSingle(),
    admin.from("chamber_legislatures").select("*").eq("id", sessionRow.legislature_id).maybeSingle(),
    admin.from("chamber_governance_configs").select("*").eq("organization_id", chamberOrgId).maybeSingle(),
    admin.from("chamber_councilors").select("*").eq("chamber_organization_id", chamberOrgId).is("deleted_at", null),
    admin.from("plenary_attendance").select("*").eq("session_id", sessionId),
    admin.from("plenary_agenda_items").select("*").eq("session_id", sessionId).is("deleted_at", null).order("order_index", { ascending: true }),
    admin.from("plenary_votes").select("*").eq("session_id", sessionId),
    admin.from("plenary_secret_receipts").select("*").eq("session_id", sessionId),
    admin.from("plenary_speakers").select("*").eq("session_id", sessionId).is("deleted_at", null).order("order_index", { ascending: true }),
    admin.from("plenary_mesa_candidates").select("*").eq("session_id", sessionId),
    admin.from("chamber_mesa_terms").select("*").eq("chamber_organization_id", chamberOrgId).is("deleted_at", null),
    sessionRow.projected_norm_node_id
      ? admin.from("norm_nodes").select("*").eq("id", sessionRow.projected_norm_node_id).maybeSingle()
      : Promise.resolve({ data: null }),
    admin.from("plenary_discussion_notes").select("*").eq("session_id", sessionId).is("deleted_at", null).order("created_at", { ascending: true }),
    admin.from("plenary_display_presets").select("*").eq("chamber_organization_id", chamberOrgId).is("deleted_at", null).order("is_default", { ascending: false }).order("created_at", { ascending: false }),
    admin.from("legislative_history_events").select("*").eq("session_id", sessionId).order("created_at", { ascending: false }).limit(150),
    admin.from("chamber_councilor_presence").select("*").eq("chamber_organization_id", chamberOrgId),
  ]);

  const sortedCouncilors = sortCouncilorsForSeats((councilorsRes.data ?? []) as ChamberCouncilor[]);
  const myCouncilor = sortedCouncilors.find((c) => c.user_id === user.id) ?? null;

  return {
    success: true,
    session: sessionRow as PlenarySession,
    chamber: orgRes.data as { id: string; name: string; slug: string },
    legislature: (legRes.data ?? null) as ChamberLegislature | null,
    governanceConfig: (govCfgRes.data ?? null) as ChamberGovernanceConfig | null,
    councilors: sortedCouncilors,
    myCouncilor,
    callerCanControl: Boolean(canControl),
    attendance: (attRes.data ?? []) as PlenaryAttendance[],
    agendaItems: (agendaRes.data ?? []) as PlenaryAgendaItem[],
    votes: (votesRes.data ?? []) as PlenaryVote[],
    secretReceipts: (receiptsRes.data ?? []) as PlenarySecretReceipt[],
    speakers: (speakersRes.data ?? []) as PlenarySpeaker[],
    mesaCandidates: (candidatesRes.data ?? []) as PlenaryMesaCandidate[],
    mesaTerms: (mesaTermsRes.data ?? []) as ChamberMesaTerm[],
    projectedNormNode: (normRes.data ?? null) as NormNode | null,
    discussionNotes: (notesRes.data ?? []) as PlenaryDiscussionNote[],
    displayPresets: (presetsRes.data ?? []) as PlenaryDisplayPreset[],
    onlinePresences: (presenceRes.data ?? []) as ChamberCouncilorPresence[],
    historyEvents: (histRes.data ?? []) as LegislativeHistoryEvent[],
  };
}

export async function updatePlenarySessionStateAction(
  sessionId: string,
  patch: {
    status?: PlenarySessionStatus;
    currentPhase?: PlenarySessionPhase;
    displayMode?: PlenaryDisplayMode;
    activeAgendaItemId?: string | null;
    activeSpeakerId?: string | null;
    projectedNormNodeId?: string | null;
    isSecretSession?: boolean;
    presidingCouncilorId?: string | null;
    extensionMinutes?: number;
    timerLabel?: string;
    timerDurationSeconds?: number;
    timerRunning?: boolean;
    timerReset?: boolean;
    showCouncilorPhotos?: boolean;
    showPresencePinOnDisplay?: boolean;
    requireLivePinToVote?: boolean;
    allowedNetworkIp?: string | null;
    rotateAttendancePin?: boolean;
    panelLayout?: PlenaryPanelLayout;
    panelConfig?: Partial<PlenaryPanelConfig>;
    replacePanelConfig?: boolean;
  }
) {
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);
    const updateData: Record<string, unknown> = { updated_by: user.id };

    if (patch.status !== undefined) {
      updateData.status = patch.status;
      if ((patch.status === "open" || patch.status === "in_voting") && !session.opened_at) {
        updateData.opened_at = new Date().toISOString();
      }
      if (patch.status === "closed") {
        updateData.closed_at = new Date().toISOString();
        updateData.timer_running = false;
      }
    }
    if (patch.currentPhase !== undefined) updateData.current_phase = patch.currentPhase;
    if (patch.displayMode !== undefined) {
      updateData.display_mode = patch.displayMode;
      if (patch.displayMode === "secreta" && patch.isSecretSession === undefined) {
        updateData.is_secret_session = true;
      }
      if (patch.displayMode !== "norma" && patch.projectedNormNodeId === undefined && session.projected_norm_node_id) {
        updateData.projected_norm_node_id = null;
      }
    }
    if (patch.activeAgendaItemId !== undefined) updateData.active_agenda_item_id = patch.activeAgendaItemId;
    if (patch.activeSpeakerId !== undefined) updateData.active_speaker_id = patch.activeSpeakerId;
    if (patch.projectedNormNodeId !== undefined) {
      updateData.projected_norm_node_id = patch.projectedNormNodeId;
      if (patch.projectedNormNodeId && patch.displayMode === undefined) {
        updateData.display_mode = "norma";
      }
    }
    if (patch.isSecretSession !== undefined) {
      updateData.is_secret_session = patch.isSecretSession;
      if (patch.isSecretSession && patch.displayMode === undefined) {
        updateData.display_mode = "secreta";
      }
    }
    if (patch.presidingCouncilorId !== undefined) {
      updateData.presiding_councilor_id = patch.presidingCouncilorId;
    }
    if (patch.extensionMinutes !== undefined) {
      updateData.extension_minutes = Math.max(0, Math.min(180, Number(patch.extensionMinutes)));
    }
    if (patch.timerLabel !== undefined) updateData.timer_label = patch.timerLabel;
    if (patch.timerDurationSeconds !== undefined) {
      updateData.timer_duration_seconds = Math.max(10, Math.min(7200, Number(patch.timerDurationSeconds)));
    }
    if (patch.showCouncilorPhotos !== undefined) {
      updateData.show_councilor_photos = Boolean(patch.showCouncilorPhotos);
    }
    if (patch.showPresencePinOnDisplay !== undefined) {
      updateData.show_presence_pin_on_display = Boolean(patch.showPresencePinOnDisplay);
    }
    if (patch.requireLivePinToVote !== undefined) {
      updateData.require_live_pin_to_vote = Boolean(patch.requireLivePinToVote);
    }
    if (patch.allowedNetworkIp !== undefined) {
      updateData.allowed_network_ip = patch.allowedNetworkIp?.trim() || null;
    }
    if (patch.rotateAttendancePin) {
      updateData.attendance_pin = String(crypto.randomInt(100000, 999999));
      updateData.attendance_pin_rotated_at = new Date().toISOString();
    }
    if (patch.panelLayout !== undefined) {
      updateData.panel_layout = patch.panelLayout === "led_almg" ? "led_almg" : "classico";
    }
    if (patch.panelConfig !== undefined) {
      if (
        patch.panelConfig.broadcast_url !== undefined &&
        patch.panelConfig.broadcast_url !== null &&
        String(patch.panelConfig.broadcast_url).trim().length > 0 &&
        !sanitizeBroadcastUrl(patch.panelConfig.broadcast_url)
      ) {
        return {
          success: false,
          error: "URL de transmissão inválida: informe um endereço HTTPS válido (ex.: link YouTube Live).",
        };
      }
      const mergedCfg = patch.replacePanelConfig
        ? patch.panelConfig
        : {
            ...(session.panel_config ?? {}),
            ...patch.panelConfig,
          };
      updateData.panel_config = normalizePanelConfig(mergedCfg);
    }

    if (patch.timerReset) {
      updateData.timer_running = false;
      updateData.timer_started_at = null;
      updateData.timer_elapsed_seconds = 0;
    } else if (patch.timerRunning !== undefined) {
      if (patch.timerRunning && !session.timer_running) {
        updateData.timer_running = true;
        updateData.timer_started_at = new Date().toISOString();
      } else if (!patch.timerRunning && session.timer_running) {
        const startedMs = session.timer_started_at ? new Date(session.timer_started_at).getTime() : Date.now();
        const deltaSec = Math.max(0, Math.round((Date.now() - startedMs) / 1000));
        updateData.timer_running = false;
        updateData.timer_started_at = null;
        updateData.timer_elapsed_seconds = (session.timer_elapsed_seconds || 0) + deltaSec;
      }
    }

    const { error } = await admin.from("plenary_sessions").update(updateData).eq("id", sessionId);
    if (error) return { success: false, error: error.message };

    if (patch.status === "closed") {
      await generateAndPersistSessionReport(admin, sessionId, user.id);
    }

    await broadcastPlenaryEvent(sessionId, "session_state_updated", session.chamber_organization_id);

    const isDisplayChange =
      patch.displayMode !== undefined ||
      patch.panelLayout !== undefined ||
      patch.panelConfig !== undefined ||
      patch.activeAgendaItemId !== undefined ||
      patch.showCouncilorPhotos !== undefined ||
      patch.showPresencePinOnDisplay !== undefined;

    if (patch.projectedNormNodeId !== undefined) {
      const { ip } = await getRequestAuditMeta();
      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId,
        entityType: "plenary_display",
        entityId: sessionId,
        entityLabel: session.title,
        action: "norm_projected",
        summary: patch.projectedNormNodeId
          ? "Dispositivo da LOM/RI projetado nos telões da Câmara."
          : "Projeção de norma nos telões limpa.",
        metadata: { projected_norm_node_id: patch.projectedNormNodeId },
        actorUserId: user.id,
        actorIp: ip,
      });
    } else if (patch.status !== undefined || patch.currentPhase !== undefined || isDisplayChange || patch.rotateAttendancePin) {
      const { ip } = await getRequestAuditMeta();
      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId,
        entityType: isDisplayChange ? "plenary_display" : "plenary_session",
        entityId: sessionId,
        entityLabel: session.title,
        action: isDisplayChange ? "display_updated" : "status_changed",
        summary: isDisplayChange
          ? `Configuração/foco do Telão e Painel LED atualizada (${String(updateData.panel_layout || session.panel_layout || "classico")}).`
          : `Estado da sessão atualizado (${String(updateData.status || session.status)} · ${String(updateData.current_phase || session.current_phase)}).`,
        afterSnapshot: updateData,
        actorUserId: user.id,
        actorIp: ip,
      });
    }

    await broadcastPlenaryEvent(sessionId, "session_state_updated");
    revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
    revalidatePath("/legislativo/historico");
    await broadcastPlenaryEvent(sessionId, "session_memory_saved", session.chamber_organization_id);
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao atualizar sessão." };
  }
}

export async function generateSessionReportAction(sessionId: string): Promise<{
  success: boolean;
  error?: string;
  report?: SessionOfficialReportPayload;
}> {
  if (!UUID_REGEX.test(sessionId)) {
    return { success: false, error: "Identificador de sessão inválido." };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: sess } = await admin
    .from("plenary_sessions")
    .select("id, chamber_organization_id, title")
    .eq("id", sessionId)
    .maybeSingle();
  if (!sess) return { success: false, error: "Sessão não encontrada." };

  const chamberOrgId = String(sess.chamber_organization_id);
  const { data: canAccess } = await supabase.rpc("can_access_chamber_plenary", {
    p_chamber_org_id: chamberOrgId,
    p_user_id: user.id,
  });
  if (!canAccess) {
    return { success: false, error: "Sem permissão nesta Câmara." };
  }

  const report = await generateAndPersistSessionReport(admin, sessionId, user.id);
  if (!report) {
    return { success: false, error: "Falha ao consolidar o relatório oficial da sessão." };
  }

  const { ip } = await getRequestAuditMeta();
  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberOrgId,
    organizationId: chamberOrgId,
    sessionId,
    entityType: "plenary_session",
    entityId: sessionId,
    entityLabel: String(sess.title || "Sessão Plenária"),
    action: "updated",
    summary: `Relatório oficial da sessão consolidado e autenticado (SHA-256 ${report.reportHash.slice(0, 12).toUpperCase()}).`,
    metadata: { report_hash: report.reportHash, generated_at: report.generatedAt },
    actorUserId: user.id,
    actorIp: ip,
  });

  revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
  revalidatePath("/legislativo/historico");
  revalidatePath("/legislativo/plenario");
  return { success: true, report };
}

export async function markPlenaryAttendanceAction(
  sessionId: string,
  input: {
    councilorId?: string;
    status: PlenaryAttendanceStatus;
    pin?: string;
    via?: "terminal" | "mesa" | "pin" | "portal";
    arrivalPhase?: "chamada_inicial" | "pequeno_expediente" | "ordem_do_dia" | "apos_tolerancia";
    notes?: string | null;
  }
) {
  if (!UUID_REGEX.test(sessionId)) return { success: false, error: "Sessão inválida." };
  const parsedAtt = plenaryAttendanceInputSchema.safeParse(input);
  if (!parsedAtt.success) {
    return {
      success: false,
      error: parsedAtt.error.issues[0]?.message || "Dados de presença inválidos.",
    };
  }
  const cleanAtt = parsedAtt.data;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Não autenticado." };

  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: session } = await admin
    .from("plenary_sessions")
    .select("*")
    .eq("id", sessionId)
    .maybeSingle();
  if (!session || session.deleted_at) {
    return { success: false, error: "Sessão não encontrada." };
  }
  if (session.status === "closed" || session.status === "cancelled") {
    return {
      success: false,
      error: "Esta sessão já foi encerrada ou cancelada; a presença regimental está bloqueada.",
    };
  }

  const chamberOrgId = session.chamber_organization_id as string;
  const { data: canControl } = await supabase.rpc("can_control_chamber_plenary", {
    p_chamber_org_id: chamberOrgId,
    p_user_id: user.id,
  });

  const { ip: clientIp, deviceLabel } = await getRequestAuditMeta();
  const isSelfPortalCheckIn = !input.councilorId;
  let targetCouncilorId = input.councilorId || null;
  let verifiedWithPin = false;

  if (!isSelfPortalCheckIn) {
    if (!canControl) {
      return {
        success: false,
        error: "Somente a Mesa/Operador pode alterar a presença de outro parlamentar.",
      };
    }
  } else {
    // Auto-confirmação pelo portal/terminal (inclui Presidente/Secretário quando confirmam a própria presença)
    if (session.status !== "open" && session.status !== "in_voting") {
      return {
        success: false,
        error: "A Mesa Diretora precisa abrir a sessão ou chamada de quórum antes da confirmação.",
      };
    }
    if (cleanAtt.status !== "presente") {
      return {
        success: false,
        error: "Pelo portal do vereador apenas é possível confirmar sua própria presença em sessão.",
      };
    }
    const { data: mine } = await admin
      .from("chamber_councilors")
      .select("id, is_voting_active")
      .eq("chamber_organization_id", chamberOrgId)
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .maybeSingle();

    if (!mine || !mine.is_voting_active) {
      return { success: false, error: "Somente vereadores ativos da Casa podem confirmar presença pelo portal." };
    }
    const allowedIp = String(session.allowed_network_ip || "").trim();
    if (allowedIp && clientIp !== allowedIp && !clientIp?.startsWith(allowedIp)) {
      return {
        success: false,
        error: "Autenticação presencial bloqueada fora da rede Wi-Fi institucional configurada pela Câmara.",
      };
    }
    const requirePin = session.require_live_pin_to_vote !== false;
    if (requirePin) {
      if ((input.pin || "").trim() !== String(session.attendance_pin)) {
        return {
          success: false,
          error: "PIN presencial incorreto ou rotacionado. Confira o código de 6 dígitos exibido agora no Telão do Plenário.",
        };
      }
      verifiedWithPin = true;
    }
    targetCouncilorId = mine.id;
  }

  if (!targetCouncilorId) {
    return { success: false, error: "Vereador não identificado para registro de presença." };
  }

  const nowIso = new Date().toISOString();
  const computedArrivalPhase: "chamada_inicial" | "pequeno_expediente" | "ordem_do_dia" | "apos_tolerancia" =
    cleanAtt.arrivalPhase ||
    (session.current_phase === "abertura"
      ? "chamada_inicial"
      : session.current_phase === "pequeno_expediente"
        ? "pequeno_expediente"
        : session.opened_at && Date.now() - new Date(session.opened_at).getTime() > 20 * 60_000
          ? "apos_tolerancia"
          : "ordem_do_dia");

  const viaMode =
    cleanAtt.via ||
    (isSelfPortalCheckIn ? (verifiedWithPin ? "pin" : "portal") : "mesa");

  const { error } = await admin.from("plenary_attendance").upsert(
    {
      session_id: sessionId,
      chamber_organization_id: chamberOrgId,
      councilor_id: targetCouncilorId,
      status: cleanAtt.status,
      arrival_phase: computedArrivalPhase,
      checked_in_at: cleanAtt.status === "presente" ? nowIso : null,
      checked_in_via: viaMode,
      ...(cleanAtt.notes !== undefined ? { notes: cleanAtt.notes?.trim() || null } : {}),
      ...(cleanAtt.status === "presente"
        ? {
            live_pin_verified_at: nowIso,
            verified_pin_snapshot: verifiedWithPin ? String(session.attendance_pin) : null,
            verified_ip: clientIp,
            verified_device_label: isSelfPortalCheckIn ? deviceLabel : "Mesa Diretora",
          }
        : {}),
    },
    { onConflict: "session_id,councilor_id" }
  );

  if (error) return { success: false, error: error.message };

  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberOrgId,
    organizationId: chamberOrgId,
    sessionId,
    entityType: "plenary_attendance",
    entityId: targetCouncilorId,
    action: "updated",
    summary: `Presença atualizada para "${cleanAtt.status}" via ${viaMode} (${computedArrivalPhase}).`,
    reason: cleanAtt.notes?.trim() || null,
    afterSnapshot: { status: cleanAtt.status, via: viaMode, arrival_phase: computedArrivalPhase },
    actorUserId: user.id,
    actorIp: clientIp,
  });

  await broadcastPlenaryEvent(sessionId, "attendance_updated", chamberOrgId);
  revalidatePath("/legislativo/plenario");
  revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
  revalidatePath("/plenario/votar");
  return { success: true };
}

export async function togglePlenaryRollCallAction(sessionId: string, openRollCall: boolean) {
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);
    if (session.deleted_at || session.status === "closed" || session.status === "cancelled") {
      return { success: false, error: "Sessão encerrada ou cancelada." };
    }

    const nowIso = new Date().toISOString();
    const currentCfg = (session.election_config as PlenaryElectionConfig) || {};
    const nextElectionCfg: PlenaryElectionConfig = {
      ...currentCfg,
      roll_call_open: openRollCall,
      roll_call_started_at: openRollCall ? nowIso : currentCfg.roll_call_started_at ?? null,
    };

    const updatePayload: Record<string, unknown> = {
      election_config: nextElectionCfg,
      updated_by: user.id,
    };
    if (openRollCall && session.status === "scheduled") {
      updatePayload.status = "open";
      updatePayload.opened_at = session.opened_at || nowIso;
      updatePayload.current_phase = "abertura";
      updatePayload.timer_running = true;
      updatePayload.timer_started_at = nowIso;
    }

    const { error } = await admin
      .from("plenary_sessions")
      .update(updatePayload)
      .eq("id", sessionId);

    if (error) return { success: false, error: error.message };

    const { ip } = await getRequestAuditMeta();
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_session",
      entityId: sessionId,
      entityLabel: session.title,
      action: "status_changed",
      summary: openRollCall
        ? "Chamada de Quórum aberta pela Mesa Diretora para confirmação dos vereadores."
        : "Chamada de Quórum encerrada pela Mesa Diretora.",
      afterSnapshot: { roll_call_open: openRollCall, status: updatePayload.status || session.status },
      actorUserId: user.id,
      actorIp: ip,
    });

    await broadcastPlenaryEvent(
      sessionId,
      openRollCall ? "roll_call_opened" : "roll_call_closed",
      session.chamber_organization_id
    );
    revalidatePath("/legislativo/plenario");
    revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
    revalidatePath("/plenario/votar");
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Erro ao controlar chamada de quórum.",
    };
  }
}

export async function getMyPendingPlenaryCallAction(organizationId: string): Promise<{
  success: boolean;
  hasActiveSession: boolean;
  error?: string;
  chamber?: { id: string; name: string; slug: string };
  session?: {
    id: string;
    title: string;
    session_type: PlenarySessionType;
    session_number: number;
    session_year: number;
    status: PlenarySessionStatus;
    current_phase: PlenarySessionPhase;
    require_live_pin_to_vote: boolean;
    allowed_network_ip?: string | null;
    roll_call_open: boolean;
    roll_call_started_at?: string | null;
  };
  councilor?: ChamberCouncilor | null;
  myAttendance?: PlenaryAttendance | null;
  quorum?: {
    presentCount: number;
    totalSeats: number;
    oneThird: number;
    absoluteMajority: number;
    twoThirds: number;
  };
  activeAgendaItem?: {
    id: string;
    code_label: string;
    title: string;
    voting_status: string;
  } | null;
}> {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false, hasActiveSession: false, error: "Organização inválida." };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, hasActiveSession: false, error: "Não autenticado." };

  const { data: ctxData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (!ctx?.authorized || !ctx.has_chamber || !ctx.chamber?.id) {
    return { success: true, hasActiveSession: false };
  }

  const chamberId = ctx.chamber.id;
  const admin = getAdminSupabase() ?? supabase;

  const { data: sessionRow } = await admin
    .from("plenary_sessions")
    .select("*")
    .eq("chamber_organization_id", chamberId)
    .in("status", ["open", "in_voting"])
    .is("deleted_at", null)
    .order("opened_at", { ascending: false, nullsFirst: false })
    .order("scheduled_for", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!sessionRow) {
    return { success: true, hasActiveSession: false };
  }

  const session = sessionRow as PlenarySession;
  const [councilorRes, attRes, legRes, itemRes] = await Promise.all([
    admin
      .from("chamber_councilors")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .maybeSingle(),
    admin.from("plenary_attendance").select("*").eq("session_id", session.id),
    admin.from("chamber_legislatures").select("total_seats").eq("id", session.legislature_id).maybeSingle(),
    session.active_agenda_item_id
      ? admin
          .from("plenary_agenda_items")
          .select("id, code_label, title, voting_status")
          .eq("id", session.active_agenda_item_id)
          .is("deleted_at", null)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const attList = (attRes.data ?? []) as PlenaryAttendance[];
  const presentCount = attList.filter((a) => a.status === "presente").length;
  const totalSeats = Number(legRes.data?.total_seats || ctx.legislature?.total_seats || 15);
  const thresholds = getQuorumThresholds(totalSeats);
  const myCouncilor = (councilorRes.data ?? null) as ChamberCouncilor | null;
  const myAttendance = myCouncilor
    ? attList.find((a) => a.councilor_id === myCouncilor.id) ?? null
    : null;

  return {
    success: true,
    hasActiveSession: true,
    chamber: {
      id: chamberId,
      name: ctx.chamber.name,
      slug: ctx.chamber.slug,
    },
    session: {
      id: session.id,
      title: session.title,
      session_type: session.session_type,
      session_number: session.session_number,
      session_year: session.session_year,
      status: session.status,
      current_phase: session.current_phase,
      require_live_pin_to_vote: session.require_live_pin_to_vote !== false,
      allowed_network_ip: session.allowed_network_ip,
      roll_call_open: Boolean(session.election_config?.roll_call_open),
      roll_call_started_at: session.election_config?.roll_call_started_at ?? null,
    },
    councilor: myCouncilor,
    myAttendance,
    quorum: {
      presentCount,
      totalSeats,
      oneThird: thresholds.oneThird,
      absoluteMajority: thresholds.absoluteMajority,
      twoThirds: thresholds.twoThirds,
    },
    activeAgendaItem: (itemRes.data ?? null) as {
      id: string;
      code_label: string;
      title: string;
      voting_status: string;
    } | null,
  };
}

export async function addPlenaryAgendaItemAction(
  sessionId: string,
  input: {
    legislativeItemId?: string | null;
    parentAgendaItemId?: string | null;
    phase?: Exclude<PlenarySessionPhase, "encerramento">;
    itemKind: PlenaryAgendaItemKind;
    codeLabel: string;
    title: string;
    summary: string;
    authorName?: string;
    authorCouncilorId?: string | null;
    originalText?: string;
    proposedText?: string;
    commissionOpinions?: PlenaryCommissionOpinion[];
    quorumRule: QuorumRule;
    votingMode: PlenaryVotingMode;
    turnNumber?: 1 | 2;
  }
) {
  try {
    const parsedAgenda = plenaryAgendaItemSchema.safeParse(input);
    if (!parsedAgenda.success) {
      return { success: false, error: parsedAgenda.error.issues[0]?.message || "Dados da pauta inválidos." };
    }
    const cleanAgenda = parsedAgenda.data;

    const { user, admin, session } = await requireChamberControlForSession(sessionId);
    const codeLabel = cleanAgenda.codeLabel;
    const title = cleanAgenda.title;

    const { data: existing } = await admin
      .from("plenary_agenda_items")
      .select("order_index")
      .eq("session_id", sessionId)
      .is("deleted_at", null)
      .order("order_index", { ascending: false })
      .limit(1);

    const nextOrder = (existing?.[0]?.order_index ?? 0) + 1;

    const { data: inserted, error } = await admin
      .from("plenary_agenda_items")
      .insert({
        session_id: sessionId,
        chamber_organization_id: session.chamber_organization_id,
        legislative_item_id: input.legislativeItemId || null,
        parent_agenda_item_id: input.parentAgendaItemId || null,
        order_index: nextOrder,
        phase: input.phase || (session.current_phase === "encerramento" ? "ordem_do_dia" : session.current_phase),
        item_kind: input.itemKind,
        code_label: codeLabel,
        title,
        summary: input.summary.trim(),
        author_name: input.authorName?.trim() || null,
        author_councilor_id: input.authorCouncilorId || null,
        original_text: input.originalText?.trim() || null,
        proposed_text: input.proposedText?.trim() || null,
        commission_opinions: input.commissionOpinions ?? [],
        quorum_rule: input.quorumRule,
        voting_mode: input.votingMode,
        turn_number: input.turnNumber === 2 ? 2 : 1,
        voting_status: "pending",
        updated_by: user.id,
      })
      .select("*")
      .single();

    if (error) return { success: false, error: error.message };

    if (!session.active_agenda_item_id && inserted?.id) {
      await admin
        .from("plenary_sessions")
        .update({ active_agenda_item_id: inserted.id })
        .eq("id", sessionId);
    }

    const { ip } = await getRequestAuditMeta();
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_agenda_item",
      entityId: String(inserted.id),
      entityLabel: `${codeLabel} — ${title}`,
      action: "created",
      summary: `Matéria adicionada à pauta: ${codeLabel} — ${title}`,
      afterSnapshot: { code_label: codeLabel, title, item_kind: input.itemKind, quorum_rule: input.quorumRule },
      actorUserId: user.id,
      actorIp: ip,
    });

    await broadcastPlenaryEvent(sessionId, "agenda_added");
    return {
      success: true,
      item: inserted as PlenaryAgendaItem,
      presidencyConflictWarning:
        input.authorCouncilorId && input.authorCouncilorId === session.presiding_councilor_id
          ? "Alerta RI Art. 85: o Presidente em exercício consta como autor desta proposição — transfira a condução ao 1º Vice-Presidente ao colocá-la em votação."
          : null,
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao adicionar pauta." };
  }
}

export async function editPlenaryAgendaItemAction(
  agendaItemId: string,
  input: {
    codeLabel?: string;
    title?: string;
    summary?: string;
    phase?: Exclude<PlenarySessionPhase, "encerramento">;
    itemKind?: PlenaryAgendaItemKind;
    quorumRule?: QuorumRule;
    votingMode?: PlenaryVotingMode;
    turnNumber?: 1 | 2;
    authorName?: string | null;
    authorCouncilorId?: string | null;
    originalText?: string | null;
    proposedText?: string | null;
    commissionOpinions?: PlenaryCommissionOpinion[];
    discussionSummary?: string | null;
    approvedAmendmentsSummary?: string | null;
    deliberationOutcomeText?: string | null;
  }
) {
  if (!UUID_REGEX.test(agendaItemId)) return { success: false, error: "Item de pauta inválido." };
  const parsed = plenaryAgendaItemEditSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Dados de edição da pauta inválidos." };
  }
  const clean = parsed.data;
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: item } = await admin
    .from("plenary_agenda_items")
    .select("*")
    .eq("id", agendaItemId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!item) return { success: false, error: "Item da pauta não encontrado." };

  try {
    const { user, session } = await requireChamberControlForSession(String(item.session_id));
    const isLockedForRules = ["voting_open", "awaiting_tiebreak", "approved", "rejected"].includes(
      String(item.voting_status)
    );

    const patch: Record<string, unknown> = { updated_by: user.id };
    if (clean.discussionSummary !== undefined) patch.discussion_summary = clean.discussionSummary?.trim() || null;
    if (clean.approvedAmendmentsSummary !== undefined) {
      patch.approved_amendments_summary = clean.approvedAmendmentsSummary?.trim() || null;
    }
    if (clean.deliberationOutcomeText !== undefined) {
      patch.deliberation_outcome_text = clean.deliberationOutcomeText?.trim() || null;
    }
    if (clean.summary !== undefined) patch.summary = clean.summary.trim();

    if (!isLockedForRules) {
      if (clean.codeLabel !== undefined) patch.code_label = clean.codeLabel;
      if (clean.title !== undefined) patch.title = clean.title;
      if (clean.phase !== undefined) patch.phase = clean.phase;
      if (clean.itemKind !== undefined) patch.item_kind = clean.itemKind;
      if (clean.quorumRule !== undefined) patch.quorum_rule = clean.quorumRule;
      if (clean.votingMode !== undefined) patch.voting_mode = clean.votingMode;
      if (clean.turnNumber !== undefined) patch.turn_number = clean.turnNumber;
      if (clean.authorName !== undefined) patch.author_name = clean.authorName?.trim() || null;
      if (clean.authorCouncilorId !== undefined) patch.author_councilor_id = clean.authorCouncilorId || null;
      if (clean.originalText !== undefined) patch.original_text = clean.originalText?.trim() || null;
      if (clean.proposedText !== undefined) patch.proposed_text = clean.proposedText?.trim() || null;
      if (clean.commissionOpinions !== undefined) patch.commission_opinions = clean.commissionOpinions;
    }

    const { data: updated, error } = await admin
      .from("plenary_agenda_items")
      .update(patch)
      .eq("id", agendaItemId)
      .select("*")
      .single();

    if (error || !updated) return { success: false, error: error?.message || "Erro ao editar matéria." };

    const { ip } = await getRequestAuditMeta();
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId: session.id,
      entityType: "plenary_agenda_item",
      entityId: agendaItemId,
      entityLabel: `${updated.code_label} — ${updated.title}`,
      action: "updated",
      summary: `Item da pauta atualizado: ${updated.code_label} — ${updated.title}`,
      beforeSnapshot: { title: item.title, code_label: item.code_label, summary: item.summary, discussion_summary: item.discussion_summary },
      afterSnapshot: patch,
      actorUserId: user.id,
      actorIp: ip,
    });

    await broadcastPlenaryEvent(session.id, "agenda_updated");
    revalidatePath(`/legislativo/plenario/${session.id}/mesa`);
    revalidatePath("/legislativo/historico");
    return { success: true, item: updated as PlenaryAgendaItem };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao editar item da pauta." };
  }
}

export async function reorderPlenaryAgendaItemsAction(sessionId: string, orderedIds: string[]) {
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);
    const validIds = orderedIds.filter((id) => UUID_REGEX.test(id));
    if (validIds.length === 0) return { success: false, error: "Lista de ordenação vazia." };

    const { error } = await admin.rpc("reorder_plenary_agenda_items_tx", {
      p_session_id: sessionId,
      p_ordered_ids: validIds,
      p_actor_user_id: user.id,
    });
    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_session",
      entityId: sessionId,
      entityLabel: session.title,
      action: "reordered",
      summary: `Ordem da pauta reorganizada (${validIds.length} itens).`,
      metadata: { ordered_ids: validIds },
      actorUserId: user.id,
    });

    await broadcastPlenaryEvent(sessionId, "agenda_reordered");
    revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao reordenar pauta." };
  }
}

export async function deletePlenaryAgendaItemAction(agendaItemId: string, reason?: string) {
  if (!UUID_REGEX.test(agendaItemId)) return { success: false, error: "Item inválido." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: item } = await admin
    .from("plenary_agenda_items")
    .select("*")
    .eq("id", agendaItemId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!item) return { success: false, error: "Item não encontrado." };

  try {
    const { user, session } = await requireChamberControlForSession(item.session_id as string);
    if (["approved", "rejected", "voting_open", "awaiting_tiebreak"].includes(String(item.voting_status))) {
      return {
        success: false,
        error: "Matéria em votação ou já deliberada não pode ser excluída diretamente; retire de pauta ou utilize retificação formal.",
      };
    }

    const { count: childCount } = await admin
      .from("plenary_agenda_items")
      .select("id", { count: "exact", head: true })
      .eq("parent_agenda_item_id", agendaItemId)
      .is("deleted_at", null);

    if ((childCount ?? 0) > 0) {
      return {
        success: false,
        error: "Esta propositura possui emendas/substitutivos vinculados na pauta. Remova os acessórios antes.",
      };
    }

    const nowIso = new Date().toISOString();
    const deleteReason = reason?.trim() || "Removido da pauta pela Mesa Diretora.";
    const { error } = await admin
      .from("plenary_agenda_items")
      .update({
        deleted_at: nowIso,
        deleted_by: user.id,
        delete_reason: deleteReason,
        updated_by: user.id,
      })
      .eq("id", agendaItemId);

    if (error) return { success: false, error: error.message };

    if (session.active_agenda_item_id === agendaItemId) {
      await admin
        .from("plenary_sessions")
        .update({ active_agenda_item_id: null, updated_by: user.id })
        .eq("id", session.id);
    }

    const { ip } = await getRequestAuditMeta();
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId: session.id,
      entityType: "plenary_agenda_item",
      entityId: agendaItemId,
      entityLabel: `${item.code_label} — ${item.title}`,
      action: "soft_deleted",
      summary: `Matéria removida da pauta para o Arquivo/Lixeira: ${item.code_label}`,
      reason: deleteReason,
      beforeSnapshot: { voting_status: item.voting_status, title: item.title },
      afterSnapshot: { deleted_at: nowIso },
      actorUserId: user.id,
      actorIp: ip,
    });

    await broadcastPlenaryEvent(item.session_id as string, "agenda_removed");
    revalidatePath(`/legislativo/plenario/${session.id}/mesa`);
    revalidatePath("/legislativo/historico");
    await broadcastPlenaryEvent(session.id, "discussion_note_deleted", session.chamber_organization_id);
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao remover item." };
  }
}

export async function controlPlenaryVotingAction(
  agendaItemId: string,
  action:
    | "open_discussion"
    | "open_voting"
    | "close_voting"
    | "defer_vista"
    | "withdraw"
    | "symbolic_verify"
) {
  if (!UUID_REGEX.test(agendaItemId)) return { success: false, error: "Item de pauta inválido." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: item } = await admin
    .from("plenary_agenda_items")
    .select("*")
    .eq("id", agendaItemId)
    .maybeSingle();
  if (!item) return { success: false, error: "Item não encontrado." };

  try {
    const { user, admin, session } = await requireChamberControlForSession(item.session_id as string);
    const agenda = item as PlenaryAgendaItem;

    if (action === "open_discussion") {
      await admin
        .from("plenary_agenda_items")
        .update({ voting_status: "in_discussion", updated_by: user.id })
        .eq("id", agendaItemId);
      await admin
        .from("plenary_sessions")
        .update({
          active_agenda_item_id: agendaItemId,
          display_mode: agenda.item_kind === "eleicao_cargo" ? "eleicao_mesa" : "pauta",
          status: session.status === "scheduled" ? "open" : session.status,
          opened_at: session.opened_at || new Date().toISOString(),
          updated_by: user.id,
        })
        .eq("id", session.id);
      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId: session.id,
        entityType: "plenary_agenda_item",
        entityId: agendaItemId,
        entityLabel: `${agenda.code_label} — ${agenda.title}`,
        action: "status_changed",
        summary: `Discussão aberta para: ${agenda.code_label}`,
        actorUserId: user.id,
      });
      await broadcastPlenaryEvent(session.id, "discussion_opened");
      return { success: true };
    }

    if (action === "open_voting") {
      await admin
        .from("plenary_agenda_items")
        .update({ voting_status: "voting_open", opened_at: new Date().toISOString(), updated_by: user.id })
        .eq("id", agendaItemId);
      await admin
        .from("plenary_sessions")
        .update({
          active_agenda_item_id: agendaItemId,
          status: "in_voting",
          display_mode: agenda.item_kind === "eleicao_cargo" ? "eleicao_mesa" : "votacao",
          opened_at: session.opened_at || new Date().toISOString(),
          updated_by: user.id,
        })
        .eq("id", session.id);
      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId: session.id,
        entityType: "plenary_agenda_item",
        entityId: agendaItemId,
        entityLabel: `${agenda.code_label} — ${agenda.title}`,
        action: "status_changed",
        summary: `Votação aberta (${agenda.voting_mode}): ${agenda.code_label}`,
        actorUserId: user.id,
      });
      await broadcastPlenaryEvent(session.id, "voting_opened");
      return { success: true };
    }

    if (action === "defer_vista") {
      await admin
        .from("plenary_agenda_items")
        .update({
          voting_status: "deferred_vista",
          result_notes: "Pedido de Vista concedido pelo prazo regimental de 2 dias (RI Art. 219 § 4º).",
          closed_at: new Date().toISOString(),
          updated_by: user.id,
        })
        .eq("id", agendaItemId);
      await admin
        .from("plenary_sessions")
        .update({ status: "open", display_mode: "pauta", updated_by: user.id })
        .eq("id", session.id);
      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId: session.id,
        entityType: "plenary_agenda_item",
        entityId: agendaItemId,
        entityLabel: `${agenda.code_label} — ${agenda.title}`,
        action: "status_changed",
        summary: `Pedido de Vista concedido (2 dias) para ${agenda.code_label}.`,
        actorUserId: user.id,
      });
      await broadcastPlenaryEvent(session.id, "vista_granted");
      return { success: true };
    }

    if (action === "withdraw") {
      await admin
        .from("plenary_agenda_items")
        .update({
          voting_status: "withdrawn",
          result_notes: "Retirado de pauta pelo autor / Mesa Diretora.",
          closed_at: new Date().toISOString(),
          updated_by: user.id,
        })
        .eq("id", agendaItemId);
      await admin
        .from("plenary_sessions")
        .update({ status: "open", display_mode: "pauta", updated_by: user.id })
        .eq("id", session.id);
      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId: session.id,
        entityType: "plenary_agenda_item",
        entityId: agendaItemId,
        entityLabel: `${agenda.code_label} — ${agenda.title}`,
        action: "status_changed",
        summary: `Matéria retirada de pauta: ${agenda.code_label}.`,
        actorUserId: user.id,
      });
      await broadcastPlenaryEvent(session.id, "item_withdrawn");
      return { success: true };
    }

    if (action === "symbolic_verify") {
      if ((agenda.symbolic_verification_count ?? 0) >= 1) {
        return {
          success: false,
          error: "Limite regimental atingido: verificação de votação simbólica permitida no máximo 1 vez por matéria (RI Art. 234).",
        };
      }
      const { data: prevVotes } = await admin
        .from("plenary_votes")
        .select("councilor_id, councilor_name_snapshot, choice, receipt_hash, cast_at")
        .eq("agenda_item_id", agendaItemId);

      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId: session.id,
        entityType: "plenary_vote",
        entityId: agendaItemId,
        entityLabel: `${agenda.code_label} — ${agenda.title}`,
        action: "vote_reset",
        summary: `Verificação Nominal acionada (RI Art. 234): snapshot da votação simbólica anterior preservado.`,
        beforeSnapshot: {
          previous_mode: agenda.voting_mode,
          votes_yes: agenda.votes_yes,
          votes_no: agenda.votes_no,
          votes_abstain: agenda.votes_abstain,
          previous_votes: prevVotes ?? [],
        },
        afterSnapshot: { voting_mode: "nominal", symbolic_verification_count: 1 },
        actorUserId: user.id,
      });

      await admin.from("plenary_votes").delete().eq("agenda_item_id", agendaItemId);
      await admin
        .from("plenary_agenda_items")
        .update({
          voting_mode: "nominal",
          symbolic_verification_count: 1,
          voting_status: "voting_open",
          votes_yes: 0,
          votes_no: 0,
          votes_abstain: 0,
          votes_blocked: 0,
          result_notes: "Conversão para chamada nominal via Verificação de Votação Simbólica (RI Art. 234).",
          updated_by: user.id,
        })
        .eq("id", agendaItemId);
      await admin
        .from("plenary_sessions")
        .update({
          active_agenda_item_id: agendaItemId,
          status: "in_voting",
          display_mode: "votacao",
          updated_by: user.id,
        })
        .eq("id", session.id);
      await broadcastPlenaryEvent(session.id, "symbolic_verification");
      return { success: true };
    }

    // action === "close_voting"
    const [{ data: attRows }, { data: legRow }] = await Promise.all([
      admin.from("plenary_attendance").select("status").eq("session_id", session.id),
      admin.from("chamber_legislatures").select("total_seats").eq("id", session.legislature_id).maybeSingle(),
    ]);

    const presentCount = (attRows ?? []).filter((a) => a.status === "presente").length;
    const totalSeats = Number(legRow?.total_seats || 15);

    if (agenda.voting_mode === "secreta") {
      const { data: ballots } = await admin
        .from("plenary_secret_ballots")
        .select("ballot_option")
        .eq("agenda_item_id", agendaItemId);

      const list = ballots ?? [];
      if (agenda.item_kind === "eleicao_cargo") {
        // Apuração da Eleição da Mesa Diretora (RI Art. 8º)
        const counts = new Map<string, number>();
        let blanks = 0;
        for (const b of list) {
          const opt = String(b.ballot_option);
          if (opt === "branco" || opt === "nulo" || opt === "abstencao") {
            blanks += 1;
          } else {
            counts.set(opt, (counts.get(opt) ?? 0) + 1);
          }
        }

        const { data: candRows } = await admin
          .from("plenary_mesa_candidates")
          .select("id, councilor_id, round_number, mesa_role")
          .eq("agenda_item_id", agendaItemId);

        const cands = candRows ?? [];
        const activeRound = cands.some((c) => c.round_number === 2) ? 2 : 1;
        const roundCands = cands.filter((c) => c.round_number === activeRound);

        const councilorIds = roundCands.map((c) => c.councilor_id);
        const { data: councilorProfiles } = councilorIds.length
          ? await admin.from("chamber_councilors").select("id, parliamentary_name, birth_date").in("id", councilorIds)
          : { data: [] };
        const profileMap = new Map(
          (councilorProfiles ?? []).map((p) => [p.id as string, p])
        );

        let maxVotes = -1;
        const ranked = roundCands.map((c) => {
          const v = counts.get(c.id as string) ?? 0;
          if (v > maxVotes) maxVotes = v;
          return { ...c, votes: v };
        });

        for (const rc of ranked) {
          await admin
            .from("plenary_mesa_candidates")
            .update({ votes_received: rc.votes, is_winner: false, tiebreak_by_age: false })
            .eq("id", rc.id);
        }

        const leaders = ranked.filter((r) => r.votes === maxVotes && maxVotes > 0);
        const absReq = Math.floor(totalSeats / 2) + 1; // 8

        let finalStatus: "approved" | "awaiting_tiebreak" | "rejected" = "approved";
        let summaryNote = "";

        if (activeRound === 1) {
          if (leaders.length === 1 && leaders[0] && leaders[0].votes >= absReq) {
            const win = leaders[0];
            await admin
              .from("plenary_mesa_candidates")
              .update({ is_winner: true })
              .eq("id", win.id);
            const p = profileMap.get(win.councilor_id as string);
            summaryNote = `Eleito em 1º Escrutínio por Maioria Absoluta: ${p?.parliamentary_name || "Candidato"} (${win.votes} votos; Brancos/Nulos: ${blanks}).`;
          } else {
            finalStatus = "awaiting_tiebreak"; // Aguarda abertura do 2º Escrutínio (Top 2)
            summaryNote = `Nenhum candidato atingiu Maioria Absoluta (${absReq} votos) no 1º Escrutínio (Brancos/Nulos: ${blanks}). Abra o 2º Escrutínio com os 2 mais votados (RI Art. 8º § 1º).`;
          }
        } else {
          if (leaders.length === 1 && leaders[0]) {
            const win = leaders[0];
            await admin
              .from("plenary_mesa_candidates")
              .update({ is_winner: true })
              .eq("id", win.id);
            const p = profileMap.get(win.councilor_id as string);
            summaryNote = `Eleito em 2º Escrutínio por Maioria Simples: ${p?.parliamentary_name || "Candidato"} (${win.votes} votos; Brancos/Nulos: ${blanks}).`;
          } else if (leaders.length > 1) {
            const resolved = resolveMesaAgeTiebreak(
              leaders.map((l) => {
                const p = profileMap.get(l.councilor_id as string);
                return {
                  councilorId: l.councilor_id as string,
                  birthDate: p?.birth_date as string | null,
                  parliamentaryName: (p?.parliamentary_name as string) || "Vereador",
                };
              })
            );
            const win = leaders.find((l) => l.councilor_id === resolved?.councilorId);
            if (win) {
              await admin
                .from("plenary_mesa_candidates")
                .update({ is_winner: true, tiebreak_by_age: true })
                .eq("id", win.id);
            }
            summaryNote = `Empate no 2º Escrutínio (${maxVotes} votos). Eleito por maior idade (RI Art. 8º § 2º): ${resolved?.parliamentaryName || "Vereador"}.`;
          } else {
            finalStatus = "rejected";
            summaryNote = `Sem votos nominais válidos no 2º Escrutínio (Brancos/Nulos: ${blanks}).`;
          }
        }

        await admin
          .from("plenary_agenda_items")
          .update({
            voting_status: finalStatus,
            votes_yes: maxVotes > 0 ? maxVotes : 0,
            votes_abstain: blanks,
            result_notes: summaryNote,
            voted_content_snapshot: agenda.proposed_text || agenda.original_text || agenda.summary || agenda.title,
            closed_at: new Date().toISOString(),
            updated_by: user.id,
          })
          .eq("id", agendaItemId);

        await admin.from("plenary_sessions").update({ status: "open", updated_by: user.id }).eq("id", session.id);
        await recordLegislativeHistory(admin, {
          chamberOrganizationId: session.chamber_organization_id,
          organizationId: session.chamber_organization_id,
          sessionId: session.id,
          entityType: "plenary_agenda_item",
          entityId: agendaItemId,
          entityLabel: `${agenda.code_label} — ${agenda.title}`,
          action: "status_changed",
          summary: `Eleição da Mesa apurada: ${summaryNote}`,
          afterSnapshot: { voting_status: finalStatus, summary: summaryNote },
          actorUserId: user.id,
        });
        await broadcastPlenaryEvent(session.id, "mesa_election_tallied");
        return { success: true, summary: summaryNote };
      }

      // Escrutínio secreto comum (ex.: Veto, Perda de Mandato, Interesse Pessoal)
      let yesCount = 0;
      let noCount = 0;
      let abstainCount = 0;
      for (const b of list) {
        if (b.ballot_option === "sim") yesCount += 1;
        else if (b.ballot_option === "nao") noCount += 1;
        else abstainCount += 1;
      }

      const evalRes = evaluatePlenaryVoteOutcome({
        quorumRule: agenda.quorum_rule,
        totalSeats,
        presentCount,
        yesCount,
        noCount,
        abstainCount,
        presidentCastTiebreak: true,
      });

      await admin
        .from("plenary_agenda_items")
        .update({
          voting_status: evalRes.outcome,
          votes_yes: yesCount,
          votes_no: noCount,
          votes_abstain: abstainCount,
          result_notes: evalRes.summary,
          voted_content_snapshot: agenda.proposed_text || agenda.original_text || agenda.summary || agenda.title,
          closed_at: new Date().toISOString(),
          updated_by: user.id,
        })
        .eq("id", agendaItemId);

      await admin.from("plenary_sessions").update({ status: "open", updated_by: user.id }).eq("id", session.id);
      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId: session.id,
        entityType: "plenary_agenda_item",
        entityId: agendaItemId,
        entityLabel: `${agenda.code_label} — ${agenda.title}`,
        action: "status_changed",
        summary: `Escrutínio secreto apurado: ${evalRes.summary}`,
        afterSnapshot: { voting_status: evalRes.outcome, yesCount, noCount, abstainCount },
        actorUserId: user.id,
      });
      await broadcastPlenaryEvent(session.id, "secret_voting_closed");
      return { success: true, summary: evalRes.summary };
    }

    // Votação Aberta (Nominal ou Simbólica)
    const { data: voteRows } = await admin
      .from("plenary_votes")
      .select("councilor_id, choice, is_tiebreak_vote, receipt_hash, cast_at, councilor_name_snapshot, party_snapshot, seat_number_snapshot")
      .eq("agenda_item_id", agendaItemId);

    const vlist = voteRows ?? [];
    const missingNames = vlist.filter((v) => !v.councilor_name_snapshot).map((v) => v.councilor_id);
    const { data: fallbackCouncilors } = missingNames.length
      ? await admin.from("chamber_councilors").select("id, parliamentary_name, party, seat_number").in("id", missingNames)
      : { data: [] };
    const cNameMap = new Map((fallbackCouncilors ?? []).map((c: any) => [String(c.id), c]));

    const frozenRollup = vlist.map((v: any) => {
      const fb = cNameMap.get(String(v.councilor_id));
      return {
        councilor_id: v.councilor_id,
        parliamentary_name: v.councilor_name_snapshot || fb?.parliamentary_name || "Vereador",
        party: v.party_snapshot ?? fb?.party ?? null,
        seat_number: v.seat_number_snapshot ?? fb?.seat_number ?? null,
        choice: v.choice,
        is_tiebreak_vote: v.is_tiebreak_vote,
        receipt_hash: v.receipt_hash,
        cast_at: v.cast_at,
      };
    });

    const yesCount = vlist.filter((v) => v.choice === "sim").length;
    const noCount = vlist.filter((v) => v.choice === "nao").length;
    const abstainCount = vlist.filter((v) => v.choice === "abstencao").length;
    const blockedCount = vlist.filter((v) => v.choice === "impedido").length;
    const presidentCastTiebreak = vlist.some((v) => v.is_tiebreak_vote);

    const evalRes = evaluatePlenaryVoteOutcome({
      quorumRule: agenda.quorum_rule,
      totalSeats,
      presentCount,
      yesCount,
      noCount,
      abstainCount,
      presidentCastTiebreak,
    });

    await admin
      .from("plenary_agenda_items")
      .update({
        voting_status: evalRes.outcome,
        votes_yes: yesCount,
        votes_no: noCount,
        votes_abstain: abstainCount,
        votes_blocked: blockedCount,
        result_notes: evalRes.summary,
        voted_content_snapshot: agenda.proposed_text || agenda.original_text || agenda.summary || agenda.title,
        voted_rollup_json: frozenRollup,
        closed_at: evalRes.outcome === "awaiting_tiebreak" ? null : new Date().toISOString(),
        updated_by: user.id,
      })
      .eq("id", agendaItemId);

    await admin
      .from("plenary_sessions")
      .update({
        status: evalRes.outcome === "awaiting_tiebreak" ? "in_voting" : "open",
        updated_by: user.id,
      })
      .eq("id", session.id);

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId: session.id,
      entityType: "plenary_agenda_item",
      entityId: agendaItemId,
      entityLabel: `${agenda.code_label} — ${agenda.title}`,
      action: "status_changed",
      summary: `Votação apurada: ${evalRes.summary}`,
      afterSnapshot: {
        voting_status: evalRes.outcome,
        yesCount,
        noCount,
        abstainCount,
        blockedCount,
        voted_rollup_json: frozenRollup,
      },
      actorUserId: user.id,
    });

    await broadcastPlenaryEvent(session.id, "voting_closed");
    return { success: true, summary: evalRes.summary };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao conduzir votação." };
  }
}

export async function rectifyAgendaVotingResultAction(agendaItemId: string, reason: string) {
  if (!UUID_REGEX.test(agendaItemId)) return { success: false, error: "Matéria inválida." };
  const reasonText = reason.trim();
  if (reasonText.length < 5) {
    return { success: false, error: "Informe o motivo regimental da retificação/anulação (mín. 5 caracteres)." };
  }

  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: item } = await admin
    .from("plenary_agenda_items")
    .select("*")
    .eq("id", agendaItemId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!item) return { success: false, error: "Matéria não encontrada." };

  try {
    const { user, session } = await requireChamberControlForSession(String(item.session_id));
    if (item.voting_mode === "secreta") {
      return {
        success: false,
        error: "Voto secreto depositado em urna não pode ser editado diretamente; registre termo de anulação formal na Memória da Sessão e abra novo item em pauta.",
      };
    }

    const { data: prevVotes } = await admin
      .from("plenary_votes")
      .select("councilor_id, councilor_name_snapshot, choice, receipt_hash, cast_at")
      .eq("agenda_item_id", agendaItemId);

    const { ip } = await getRequestAuditMeta();
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId: session.id,
      entityType: "plenary_vote",
      entityId: agendaItemId,
      entityLabel: `${item.code_label} — ${item.title}`,
      action: "vote_rectified",
      summary: `Votação reaberta/retificada pela Mesa: ${item.code_label}`,
      reason: reasonText,
      beforeSnapshot: {
        voting_status: item.voting_status,
        votes_yes: item.votes_yes,
        votes_no: item.votes_no,
        votes_abstain: item.votes_abstain,
        votes: prevVotes ?? [],
      },
      afterSnapshot: { voting_status: "pending" },
      actorUserId: user.id,
      actorIp: ip,
    });

    await admin.from("plenary_votes").delete().eq("agenda_item_id", agendaItemId);
    await admin
      .from("plenary_agenda_items")
      .update({
        voting_status: "pending",
        votes_yes: 0,
        votes_no: 0,
        votes_abstain: 0,
        votes_blocked: 0,
        voted_rollup_json: null,
        result_notes: `Retificação regimental: ${reasonText}`,
        closed_at: null,
        updated_by: user.id,
      })
      .eq("id", agendaItemId);

    await broadcastPlenaryEvent(session.id, "voting_rectified");
    revalidatePath(`/legislativo/plenario/${session.id}/mesa`);
    revalidatePath("/legislativo/historico");
    await broadcastPlenaryEvent(session.id, "discussion_note_deleted", session.chamber_organization_id);
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao retificar votação." };
  }
}

export async function castPlenaryVoteAction(
  agendaItemId: string,
  input: {
    choice?: PlenaryVoteChoice;
    candidateId?: string;
    asTiebreak?: boolean;
    councilorIdOverride?: string;
    pin?: string;
  }
) {
  if (!UUID_REGEX.test(agendaItemId)) return { success: false, error: "Item inválido." };

  const parsedVote = plenaryVoteInputSchema.safeParse(input);
  if (!parsedVote.success) {
    return { success: false, error: parsedVote.error.issues[0]?.message || "Dados de voto inválidos." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Não autenticado." };

  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: item } = await admin
    .from("plenary_agenda_items")
    .select("*")
    .eq("id", agendaItemId)
    .maybeSingle();
  if (!item) return { success: false, error: "Matéria não encontrada." };

  const agenda = item as PlenaryAgendaItem;
  if (agenda.voting_status !== "voting_open" && agenda.voting_status !== "awaiting_tiebreak") {
    return { success: false, error: "Esta matéria não está aberta para votação no momento." };
  }

  const { data: sessionRow } = await admin
    .from("plenary_sessions")
    .select("*")
    .eq("id", agenda.session_id)
    .maybeSingle();
  if (!sessionRow || sessionRow.deleted_at) return { success: false, error: "Sessão não encontrada." };
  const session = sessionRow as PlenarySession;
  if (session.status !== "open" && session.status !== "in_voting") {
    return { success: false, error: "A sessão não está aberta para votação no momento." };
  }

  const { data: canControl } = await supabase.rpc("can_control_chamber_plenary", {
    p_chamber_org_id: session.chamber_organization_id,
    p_user_id: user.id,
  });

  // Identifica o vereador votante
  let councilor: ChamberCouncilor | null = null;
  if (input.councilorIdOverride) {
    if (!canControl) {
      return { success: false, error: "Somente a Mesa/Operador pode lançar chamada nominal de bancada." };
    }
    if (agenda.voting_mode === "secreta") {
      return {
        success: false,
        error: "Sigilo absoluto (RI Art. 231): voto em escrutínio secreto deve ser registrado apenas pelo login individual do vereador.",
      };
    }
    const { data: targetC } = await admin
      .from("chamber_councilors")
      .select("*")
      .eq("id", input.councilorIdOverride)
      .eq("chamber_organization_id", session.chamber_organization_id)
      .maybeSingle();
    councilor = (targetC ?? null) as ChamberCouncilor | null;
  } else {
    const { data: mine } = await admin
      .from("chamber_councilors")
      .select("*")
      .eq("chamber_organization_id", session.chamber_organization_id)
      .eq("user_id", user.id)
      .maybeSingle();
    councilor = (mine ?? null) as ChamberCouncilor | null;
  }

  if (!councilor || !councilor.is_voting_active) {
    return { success: false, error: "Vereador ativo não vinculado a esta conta nesta Câmara." };
  }

  // Checa presença e impedimento (RI Art. 227) + autenticação presencial ao vivo
  const { ip: clientIp, deviceLabel } = await getRequestAuditMeta();
  const { data: att } = await admin
    .from("plenary_attendance")
    .select("status, checked_in_via, verified_pin_snapshot")
    .eq("session_id", session.id)
    .eq("councilor_id", councilor.id)
    .maybeSingle();

  if (!att || att.status === "ausente" || att.status === "licenciado") {
    return { success: false, error: "Registre presença em plenário antes de votar (RI Art. 32)." };
  }
  if (att.status === "impedido" && input.choice !== "impedido") {
    return { success: false, error: "Vereador marcado como IMPEDIDO nesta matéria (interesse pessoal — RI Art. 227)." };
  }

  let presenceMode = input.councilorIdOverride ? "mesa_nominal" : "terminal";
  if (!input.councilorIdOverride) {
    const allowedIp = String(session.allowed_network_ip || "").trim();
    if (allowedIp && clientIp !== allowedIp && !clientIp?.startsWith(allowedIp)) {
      return {
        success: false,
        error: "Voto pelo celular/tablet permitido apenas conectado à rede Wi-Fi oficial da Câmara Municipal.",
      };
    }

    const requireLivePin = session.require_live_pin_to_vote !== false;
    const isMesaPresent = att.checked_in_via === "mesa";
    const snapshotMatches = att.verified_pin_snapshot === String(session.attendance_pin);
    const submittedPinMatches = (input.pin || "").trim() === String(session.attendance_pin);

    if (requireLivePin && !isMesaPresent && !snapshotMatches && !submittedPinMatches) {
      return {
        success: false,
        requiresLivePin: true,
        error:
          "PIN presencial rotacionado ou não validado. Informe o código de 6 dígitos exibido agora no Telão do Plenário para autenticar seu voto.",
      };
    }

    if (submittedPinMatches && !snapshotMatches) {
      await admin
        .from("plenary_attendance")
        .update({
          live_pin_verified_at: new Date().toISOString(),
          verified_pin_snapshot: String(session.attendance_pin),
          verified_ip: clientIp,
          verified_device_label: deviceLabel,
        })
        .eq("session_id", session.id)
        .eq("councilor_id", councilor.id);
    }

    presenceMode = isMesaPresent
      ? "mesa_chamada"
      : allowedIp
        ? "live_pin_wifi"
        : "live_pin_telao";
  }

  const isPresident = session.presiding_councilor_id === councilor.id;
  if (
    isPresident &&
    agenda.voting_mode === "nominal" &&
    agenda.quorum_rule === "maioria_simples" &&
    agenda.voting_status === "voting_open" &&
    input.choice !== "impedido"
  ) {
    return {
      success: false,
      error:
        "Regra da Presidência (RI Art. 86 e Art. 228): em votação nominal de maioria simples, o Presidente vota apenas em caso de empate (ou diretamente em quórum 2/3 e escrutínio secreto).",
    };
  }

  const receiptHash = crypto
    .createHash("sha256")
    .update(`${agendaItemId}:${councilor.id}:${Date.now()}:${crypto.randomBytes(6).toString("hex")}`)
    .digest("hex")
    .slice(0, 16)
    .toUpperCase();

  if (agenda.voting_mode === "secreta") {
    const ballotOption =
      agenda.item_kind === "eleicao_cargo"
        ? input.candidateId || "branco"
        : input.choice || "abstencao";

    // Verifica se já votou no escrutínio secreto
    const { data: existingReceipt } = await admin
      .from("plenary_secret_receipts")
      .select("id")
      .eq("agenda_item_id", agendaItemId)
      .eq("councilor_id", councilor.id)
      .maybeSingle();

    if (existingReceipt) {
      return {
        success: false,
        error: "Voto em escrutínio secreto já depositado na urna para esta matéria (imutável — RI Art. 231).",
      };
    }

    const { data: atomicRes, error: atomicErr } = await admin.rpc("cast_secret_ballot_atomic", {
      p_agenda_item_id: agendaItemId,
      p_session_id: session.id,
      p_chamber_org_id: session.chamber_organization_id,
      p_councilor_id: councilor.id,
      p_receipt_hash: receiptHash,
      p_ballot_option: ballotOption,
      p_cast_ip: clientIp,
      p_presence_mode: presenceMode,
    });
    if (atomicErr) return { success: false, error: atomicErr.message };
    const atomicPayload = atomicRes as { ok?: boolean; error?: string } | null;
    if (!atomicPayload?.ok) {
      return { success: false, error: atomicPayload?.error || "Erro ao depositar voto em escrutínio secreto." };
    }

    await broadcastPlenaryEvent(session.id, "secret_ballot_deposited");
    return { success: true, receiptHash, secret: true };
  }

  // Votação Aberta (Nominal / Simbólica)
  const choice: PlenaryVoteChoice = input.choice || "sim";
  const isTiebreakVote = Boolean(input.asTiebreak || agenda.voting_status === "awaiting_tiebreak");

    const { error: voteErr } = await admin.from("plenary_votes").upsert(
    {
      agenda_item_id: agendaItemId,
      session_id: session.id,
      chamber_organization_id: session.chamber_organization_id,
      councilor_id: councilor.id,
      choice,
      is_tiebreak_vote: isTiebreakVote,
      receipt_hash: receiptHash,
      councilor_name_snapshot: councilor.parliamentary_name,
      party_snapshot: councilor.party ?? null,
      seat_number_snapshot: councilor.seat_number ?? null,
      cast_by_user_id: user.id,
      cast_ip: clientIp,
      presence_verification_mode: presenceMode,
    },
    { onConflict: "agenda_item_id,councilor_id" }
  );

  if (voteErr) return { success: false, error: voteErr.message };

  await recordLegislativeHistory(admin, {
    chamberOrganizationId: session.chamber_organization_id,
    organizationId: session.chamber_organization_id,
    sessionId: session.id,
    entityType: "plenary_vote",
    entityId: agendaItemId,
    entityLabel: `${agenda.code_label} — ${councilor.parliamentary_name}`,
    action: "vote_cast",
    summary: `Voto nominal registrado por ${councilor.parliamentary_name}: ${choice.toUpperCase()}`,
    afterSnapshot: { councilor_id: councilor.id, choice, receipt_hash: receiptHash },
    actorUserId: user.id,
    actorIp: clientIp,
  });

  const { data: allVotes } = await admin
    .from("plenary_votes")
    .select("choice")
    .eq("agenda_item_id", agendaItemId);

  const list = allVotes ?? [];
  await admin
    .from("plenary_agenda_items")
    .update({
      votes_yes: list.filter((v) => v.choice === "sim").length,
      votes_no: list.filter((v) => v.choice === "nao").length,
      votes_abstain: list.filter((v) => v.choice === "abstencao").length,
      votes_blocked: list.filter((v) => v.choice === "impedido").length,
    })
    .eq("id", agendaItemId);

  await broadcastPlenaryEvent(session.id, "open_vote_cast");
  return { success: true, receiptHash, secret: false };
}

export async function managePlenarySpeakerAction(
  sessionId: string,
  op: "queue" | "start" | "finish" | "cancel",
  input: {
    speakerId?: string;
    councilorId?: string;
    speakerName?: string;
    speechKind?: PlenarySpeechKind;
    allocatedSeconds?: number;
    topic?: string;
  }
) {
  if (!UUID_REGEX.test(sessionId)) return { success: false, error: "Sessão inválida." };
  const parsedSpeaker = plenarySpeakerInputSchema.safeParse(input);
  if (!parsedSpeaker.success) {
    return {
      success: false,
      error: parsedSpeaker.error.issues[0]?.message || "Dados de orador na Tribuna inválidos.",
    };
  }
  const cleanSpeaker = parsedSpeaker.data;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Não autenticado." };

  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: session } = await admin
    .from("plenary_sessions")
    .select("*")
    .eq("id", sessionId)
    .maybeSingle();
  if (!session) return { success: false, error: "Sessão não encontrada." };

  const modCheck = await requireModuleEnabled(session.chamber_organization_id as string, "legislative");
  if (!modCheck.ok) return { success: false, error: modCheck.error };

  const { data: canControl } = await supabase.rpc("can_control_chamber_plenary", {
    p_chamber_org_id: session.chamber_organization_id,
    p_user_id: user.id,
  });

  if (op === "queue") {
    let councilorId = cleanSpeaker.councilorId || null;
    let speakerName = cleanSpeaker.speakerName?.trim() || "";

    if (!canControl || !speakerName) {
      const { data: mine } = await admin
        .from("chamber_councilors")
        .select("id, parliamentary_name")
        .eq("chamber_organization_id", session.chamber_organization_id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (mine) {
        councilorId = councilorId || mine.id;
        speakerName = speakerName || mine.parliamentary_name;
      }
    }

    if (!speakerName) {
      return { success: false, error: "Informe o nome do orador inscrito." };
    }

    const kind: PlenarySpeechKind = cleanSpeaker.speechKind || "grande_expediente";
    const preset = PLENARY_SPEECH_PRESETS[kind];
    const { data: maxOrder } = await admin
      .from("plenary_speakers")
      .select("order_index")
      .eq("session_id", sessionId)
      .order("order_index", { ascending: false })
      .limit(1);

    const { data: insertedSp, error } = await admin
      .from("plenary_speakers")
      .insert({
        session_id: sessionId,
        chamber_organization_id: session.chamber_organization_id,
        councilor_id: councilorId,
        speaker_name: speakerName,
        speech_kind: kind,
        allocated_seconds: cleanSpeaker.allocatedSeconds || preset.seconds,
        status: "queued",
        topic: cleanSpeaker.topic?.trim() || null,
        order_index: (maxOrder?.[0]?.order_index ?? 0) + 1,
        updated_by: user.id,
      })
      .select("id")
      .single();
    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_speaker",
      entityId: String(insertedSp?.id || sessionId),
      entityLabel: speakerName,
      action: "created",
      summary: `Orador inscrito na Tribuna: ${speakerName} (${preset.label})`,
      afterSnapshot: { speaker_name: speakerName, speech_kind: kind, topic: cleanSpeaker.topic || null },
      actorUserId: user.id,
    });

    await broadcastPlenaryEvent(sessionId, "speaker_queued");
    return { success: true };
  }

  if (!canControl) {
    return { success: false, error: "Somente a Mesa/Operador pode iniciar ou encerrar falas na Tribuna." };
  }
  if (!input.speakerId) return { success: false, error: "Orador não especificado." };

  if (op === "start") {
    // Finaliza qualquer outro orador falando antes de dar a palavra ao próximo
    await admin
      .from("plenary_speakers")
      .update({ status: "completed", ended_at: new Date().toISOString(), updated_by: user.id })
      .eq("session_id", sessionId)
      .eq("status", "speaking");

    const { data: sp } = await admin
      .from("plenary_speakers")
      .update({ status: "speaking", started_at: new Date().toISOString(), updated_by: user.id })
      .eq("id", input.speakerId)
      .select("*")
      .single();

    if (sp) {
      const preset = PLENARY_SPEECH_PRESETS[sp.speech_kind as PlenarySpeechKind];
      await admin
        .from("plenary_sessions")
        .update({
          active_speaker_id: sp.id,
          display_mode: "tribuna",
          timer_label: `${sp.speaker_name} · ${preset?.label || "Tribuna"}`,
          timer_duration_seconds: sp.allocated_seconds,
          timer_running: true,
          timer_started_at: new Date().toISOString(),
          timer_elapsed_seconds: 0,
          updated_by: user.id,
        })
        .eq("id", sessionId);

      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId,
        entityType: "plenary_speaker",
        entityId: sp.id,
        entityLabel: sp.speaker_name,
        action: "status_changed",
        summary: `Palavra concedida na Tribuna para ${sp.speaker_name}`,
        actorUserId: user.id,
      });
    }
    await broadcastPlenaryEvent(sessionId, "speaker_started");
    return { success: true };
  }

  if (op === "finish" || op === "cancel") {
    const nextStatus = op === "finish" ? "completed" : "cancelled";
    await admin
      .from("plenary_speakers")
      .update({
        status: nextStatus,
        ended_at: new Date().toISOString(),
        updated_by: user.id,
      })
      .eq("id", input.speakerId);

    if (session.active_speaker_id === input.speakerId) {
      await admin
        .from("plenary_sessions")
        .update({
          active_speaker_id: null,
          timer_running: false,
          timer_started_at: null,
          updated_by: user.id,
        })
        .eq("id", sessionId);
    }
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_speaker",
      entityId: input.speakerId,
      action: op === "cancel" ? "cancelled" : "status_changed",
      summary: op === "cancel" ? "Inscrição na Tribuna cancelada." : "Pronunciamento na Tribuna concluído.",
      actorUserId: user.id,
    });
    await broadcastPlenaryEvent(sessionId, "speaker_ended");
    return { success: true };
  }

  return { success: false, error: "Operação de tribuna inválida." };
}

export async function editPlenarySpeakerAction(
  speakerId: string,
  input: {
    speakerName?: string | null;
    councilorId?: string | null;
    speechKind?: PlenarySpeechKind;
    allocatedSeconds?: number;
    topic?: string | null;
    speechSummary?: string | null;
    highlights?: string | null;
  }
) {
  if (!UUID_REGEX.test(speakerId)) return { success: false, error: "Orador inválido." };
  const parsed = plenarySpeakerInputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Dados do orador inválidos." };
  }
  const clean = parsed.data;
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: existing } = await admin
    .from("plenary_speakers")
    .select("*")
    .eq("id", speakerId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!existing) return { success: false, error: "Inscrição de orador não encontrada." };

  try {
    const { user, session } = await requireChamberControlForSession(String(existing.session_id));
    const patch: Record<string, unknown> = { updated_by: user.id };
    if (clean.speakerName !== undefined && clean.speakerName?.trim()) patch.speaker_name = clean.speakerName.trim();
    if (clean.councilorId !== undefined) patch.councilor_id = clean.councilorId || null;
    if (clean.speechKind !== undefined) patch.speech_kind = clean.speechKind;
    if (clean.allocatedSeconds !== undefined) patch.allocated_seconds = clean.allocatedSeconds;
    if (clean.topic !== undefined) patch.topic = clean.topic?.trim() || null;
    if (clean.speechSummary !== undefined) patch.speech_summary = clean.speechSummary?.trim() || null;
    if (clean.highlights !== undefined) patch.highlights = clean.highlights?.trim() || null;

    const { data: updated, error } = await admin
      .from("plenary_speakers")
      .update(patch)
      .eq("id", speakerId)
      .select("*")
      .single();

    if (error || !updated) return { success: false, error: error?.message || "Erro ao editar orador." };

    if (session.active_speaker_id === speakerId) {
      const preset = PLENARY_SPEECH_PRESETS[updated.speech_kind as PlenarySpeechKind];
      await admin
        .from("plenary_sessions")
        .update({
          timer_label: `${updated.speaker_name} · ${preset?.label || "Tribuna"}`,
          timer_duration_seconds: updated.allocated_seconds,
          updated_by: user.id,
        })
        .eq("id", session.id);
    }

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId: session.id,
      entityType: "plenary_speaker",
      entityId: speakerId,
      entityLabel: updated.speaker_name,
      action: "updated",
      summary: `Registro da Tribuna atualizado para ${updated.speaker_name}.`,
      beforeSnapshot: { topic: existing.topic, allocated_seconds: existing.allocated_seconds, speech_summary: existing.speech_summary },
      afterSnapshot: patch,
      actorUserId: user.id,
    });

    await broadcastPlenaryEvent(session.id, "speaker_updated");
    revalidatePath(`/legislativo/plenario/${session.id}/mesa`);
    return { success: true, speaker: updated as PlenarySpeaker };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao editar orador." };
  }
}

export async function deletePlenarySpeakerAction(speakerId: string, reason?: string) {
  if (!UUID_REGEX.test(speakerId)) return { success: false, error: "Orador inválido." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: existing } = await admin
    .from("plenary_speakers")
    .select("*")
    .eq("id", speakerId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!existing) return { success: false, error: "Orador não encontrado." };

  try {
    const { user, session } = await requireChamberControlForSession(String(existing.session_id));
    const nowIso = new Date().toISOString();
    const deleteReason = reason?.trim() || "Inscrição removida pela Mesa Diretora.";

    await admin
      .from("plenary_speakers")
      .update({
        deleted_at: nowIso,
        deleted_by: user.id,
        delete_reason: deleteReason,
        updated_by: user.id,
      })
      .eq("id", speakerId);

    if (session.active_speaker_id === speakerId) {
      await admin
        .from("plenary_sessions")
        .update({ active_speaker_id: null, timer_running: false, timer_started_at: null, updated_by: user.id })
        .eq("id", session.id);
    }

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId: session.id,
      entityType: "plenary_speaker",
      entityId: speakerId,
      entityLabel: existing.speaker_name,
      action: "soft_deleted",
      summary: `Inscrição removida da Tribuna: ${existing.speaker_name}`,
      reason: deleteReason,
      actorUserId: user.id,
    });

    await broadcastPlenaryEvent(session.id, "speaker_removed");
    revalidatePath(`/legislativo/plenario/${session.id}/mesa`);
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao remover orador." };
  }
}

export async function addPlenaryDiscussionNoteAction(
  sessionId: string,
  input: {
    agendaItemId?: string | null;
    speakerId?: string | null;
    councilorId?: string | null;
    speakerName?: string | null;
    noteType: PlenaryDiscussionNoteType;
    title?: string | null;
    content: string;
    isApprovedResolution?: boolean;
  }
) {
  const parsed = plenaryDiscussionNoteSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Dados de discussão inválidos." };
  }
  const clean = parsed.data;
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);

    let resolvedSpeakerName = clean.speakerName?.trim() || null;
    if (!resolvedSpeakerName && clean.councilorId) {
      const { data: c } = await admin
        .from("chamber_councilors")
        .select("parliamentary_name")
        .eq("id", clean.councilorId)
        .maybeSingle();
      resolvedSpeakerName = (c?.parliamentary_name as string | undefined) || null;
    }

    const { data: inserted, error } = await admin
      .from("plenary_discussion_notes")
      .insert({
        session_id: sessionId,
        chamber_organization_id: session.chamber_organization_id,
        agenda_item_id: clean.agendaItemId || null,
        speaker_id: clean.speakerId || null,
        councilor_id: clean.councilorId || null,
        speaker_name: resolvedSpeakerName,
        note_type: clean.noteType,
        title: clean.title?.trim() || null,
        content: clean.content.trim(),
        is_approved_resolution: Boolean(clean.isApprovedResolution),
        recorded_by: user.id,
        updated_by: user.id,
      })
      .select("*")
      .single();

    if (error || !inserted) {
      return { success: false, error: error?.message || "Erro ao salvar nota de discussão." };
    }

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_discussion_note",
      entityId: String(inserted.id),
      entityLabel: clean.title?.trim() || resolvedSpeakerName || clean.noteType,
      action: "discussion_recorded",
      summary: `Discussão registrada (${clean.noteType}): ${clean.title?.trim() || clean.content.slice(0, 80)}`,
      afterSnapshot: { note_type: clean.noteType, agenda_item_id: clean.agendaItemId || null, is_approved_resolution: Boolean(clean.isApprovedResolution) },
      actorUserId: user.id,
    });

    await broadcastPlenaryEvent(sessionId, "discussion_note_added");
    revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
    revalidatePath("/legislativo/historico");
    return { success: true, note: inserted as PlenaryDiscussionNote };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao salvar discussão." };
  }
}

export async function editPlenaryDiscussionNoteAction(
  noteId: string,
  input: {
    agendaItemId?: string | null;
    noteType?: PlenaryDiscussionNoteType;
    speakerName?: string | null;
    title?: string | null;
    content?: string;
    isApprovedResolution?: boolean;
  }
) {
  if (!UUID_REGEX.test(noteId)) return { success: false, error: "Nota inválida." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: existing } = await admin
    .from("plenary_discussion_notes")
    .select("*")
    .eq("id", noteId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!existing) return { success: false, error: "Registro de discussão não encontrado." };

  try {
    const { user, session } = await requireChamberControlForSession(String(existing.session_id));
    const patch: Record<string, unknown> = { updated_by: user.id };
    if (input.agendaItemId !== undefined) patch.agenda_item_id = input.agendaItemId || null;
    if (input.noteType !== undefined) patch.note_type = input.noteType;
    if (input.speakerName !== undefined) patch.speaker_name = input.speakerName?.trim() || null;
    if (input.title !== undefined) patch.title = input.title?.trim() || null;
    if (input.content !== undefined && input.content.trim().length >= 3) patch.content = input.content.trim();
    if (input.isApprovedResolution !== undefined) patch.is_approved_resolution = Boolean(input.isApprovedResolution);

    const { data: updated, error } = await admin
      .from("plenary_discussion_notes")
      .update(patch)
      .eq("id", noteId)
      .select("*")
      .single();
    if (error || !updated) return { success: false, error: error?.message || "Erro ao editar nota." };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId: session.id,
      entityType: "plenary_discussion_note",
      entityId: noteId,
      entityLabel: updated.title || updated.note_type,
      action: "updated",
      summary: `Registro de discussão editado (${updated.note_type}).`,
      beforeSnapshot: { content: existing.content, title: existing.title },
      afterSnapshot: patch,
      actorUserId: user.id,
    });

    revalidatePath(`/legislativo/plenario/${session.id}/mesa`);
    revalidatePath("/legislativo/historico");
    await broadcastPlenaryEvent(session.id, "discussion_note_updated", session.chamber_organization_id);
    return { success: true, note: updated as PlenaryDiscussionNote };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao editar discussão." };
  }
}

export async function deletePlenaryDiscussionNoteAction(noteId: string, reason?: string) {
  if (!UUID_REGEX.test(noteId)) return { success: false, error: "Nota inválida." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: existing } = await admin
    .from("plenary_discussion_notes")
    .select("*")
    .eq("id", noteId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!existing) return { success: false, error: "Nota não encontrada." };

  try {
    const { user, session } = await requireChamberControlForSession(String(existing.session_id));
    const deleteReason = reason?.trim() || "Registro removido da memória da sessão.";
    await admin
      .from("plenary_discussion_notes")
      .update({
        deleted_at: new Date().toISOString(),
        deleted_by: user.id,
        delete_reason: deleteReason,
        updated_by: user.id,
      })
      .eq("id", noteId);

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId: session.id,
      entityType: "plenary_discussion_note",
      entityId: noteId,
      entityLabel: existing.title || existing.note_type,
      action: "soft_deleted",
      summary: `Nota de discussão removida (${existing.note_type}).`,
      reason: deleteReason,
      beforeSnapshot: { content: existing.content },
      actorUserId: user.id,
    });

    revalidatePath(`/legislativo/plenario/${session.id}/mesa`);
    revalidatePath("/legislativo/historico");
    await broadcastPlenaryEvent(session.id, "discussion_note_deleted", session.chamber_organization_id);
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao remover discussão." };
  }
}

export async function savePlenaryDisplayPresetAction(
  sessionId: string,
  input: {
    id?: string | null;
    name: string;
    description?: string | null;
    panelLayout: PlenaryPanelLayout;
    panelConfig?: Partial<PlenaryPanelConfig>;
    isDefault?: boolean;
  }
) {
  const parsed = plenaryDisplayPresetSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Dados do preset inválidos." };
  }
  const clean = parsed.data;
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);
    const rawCfg = (clean.panelConfig ?? session.panel_config ?? {}) as Partial<PlenaryPanelConfig>;
    if (
      rawCfg.broadcast_url !== undefined &&
      rawCfg.broadcast_url !== null &&
      String(rawCfg.broadcast_url).trim().length > 0 &&
      !sanitizeBroadcastUrl(rawCfg.broadcast_url)
    ) {
      return {
        success: false,
        error: "URL de transmissão inválida no preset: informe um endereço HTTPS válido.",
      };
    }
    const normalizedCfg = normalizePanelConfig(rawCfg);

    if (clean.isDefault) {
      await admin
        .from("plenary_display_presets")
        .update({ is_default: false, updated_by: user.id })
        .eq("chamber_organization_id", session.chamber_organization_id)
        .is("deleted_at", null);
    }

    if (input.id && UUID_REGEX.test(input.id)) {
      const { data: updated, error } = await admin
        .from("plenary_display_presets")
        .update({
          name: clean.name,
          description: clean.description?.trim() || null,
          panel_layout: clean.panelLayout,
          panel_config: normalizedCfg,
          is_default: Boolean(clean.isDefault),
          updated_by: user.id,
        })
        .eq("id", input.id)
        .eq("chamber_organization_id", session.chamber_organization_id)
        .select("*")
        .single();
      if (error || !updated) return { success: false, error: error?.message || "Erro ao atualizar preset." };

      await recordLegislativeHistory(admin, {
        chamberOrganizationId: session.chamber_organization_id,
        organizationId: session.chamber_organization_id,
        sessionId,
        entityType: "plenary_display_preset",
        entityId: String(updated.id),
        entityLabel: updated.name,
        action: "updated",
        summary: `Preset de Telão atualizado: ${updated.name}`,
        actorUserId: user.id,
      });

      revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
      revalidatePath("/legislativo/plenario");
      await broadcastPlenaryEvent(sessionId, "preset_updated", session.chamber_organization_id);
      return { success: true, preset: updated as PlenaryDisplayPreset };
    }

    const { data: inserted, error } = await admin
      .from("plenary_display_presets")
      .insert({
        chamber_organization_id: session.chamber_organization_id,
        name: clean.name,
        description: clean.description?.trim() || null,
        panel_layout: clean.panelLayout,
        panel_config: normalizedCfg,
        is_default: Boolean(clean.isDefault),
        created_by: user.id,
        updated_by: user.id,
      })
      .select("*")
      .single();

    if (error || !inserted) return { success: false, error: error?.message || "Erro ao salvar preset." };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_display_preset",
      entityId: String(inserted.id),
      entityLabel: inserted.name,
      action: "created",
      summary: `Preset de Telão salvo: ${inserted.name}`,
      actorUserId: user.id,
    });

    revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
    revalidatePath("/legislativo/plenario");
    await broadcastPlenaryEvent(sessionId, "preset_created", session.chamber_organization_id);
    return { success: true, preset: inserted as PlenaryDisplayPreset };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao salvar preset de telão." };
  }
}

export async function deletePlenaryDisplayPresetAction(sessionId: string, presetId: string) {
  if (!UUID_REGEX.test(presetId)) return { success: false, error: "Preset inválido." };
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);
    const { data: existing } = await admin
      .from("plenary_display_presets")
      .select("id, name")
      .eq("id", presetId)
      .eq("chamber_organization_id", session.chamber_organization_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (!existing) return { success: false, error: "Preset não encontrado." };

    await admin
      .from("plenary_display_presets")
      .update({ deleted_at: new Date().toISOString(), deleted_by: user.id, updated_by: user.id })
      .eq("id", presetId);

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_display_preset",
      entityId: presetId,
      entityLabel: existing.name,
      action: "soft_deleted",
      summary: `Preset de Telão removido: ${existing.name}`,
      actorUserId: user.id,
    });

    revalidatePath(`/legislativo/plenario/${sessionId}/mesa`);
    revalidatePath("/legislativo/plenario");
    await broadcastPlenaryEvent(sessionId, "preset_deleted", session.chamber_organization_id);
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao excluir preset." };
  }
}

export async function updateElectionPrePosseAction(
  sessionId: string,
  input: {
    includeVice2?: boolean;
    enabledRoles?: ChamberMesaRole[];
    targetBiennium?: string;
    councilorId?: string;
    checkPatch?: Partial<PlenaryPrePosseCheck>;
  }
) {
  try {
    const { admin, session } = await requireChamberControlForSession(sessionId);
    const currentCfg: PlenaryElectionConfig = (session.election_config as PlenaryElectionConfig) || {};
    const [{ data: govCfgRow }, { data: legRow }] = await Promise.all([
      admin
        .from("chamber_governance_configs")
        .select("*")
        .eq("organization_id", session.chamber_organization_id)
        .maybeSingle(),
      admin
        .from("chamber_legislatures")
        .select("total_seats")
        .eq("id", session.legislature_id)
        .maybeSingle(),
    ]);

    const govCfg = (govCfgRow as ChamberGovernanceConfig | null) ?? null;
    const baseRoles = resolveChamberMesaRoles(
      govCfg,
      input.includeVice2 ?? currentCfg.include_vice_2
    );

    let enabledRoles: ChamberMesaRole[];
    if (Array.isArray(input.enabledRoles) && input.enabledRoles.length > 0) {
      const set = new Set<ChamberMesaRole>(["presidente", ...input.enabledRoles]);
      enabledRoles = Array.from(set);
    } else if (typeof input.includeVice2 === "boolean") {
      const prevSet = new Set<ChamberMesaRole>(
        currentCfg.enabled_roles && currentCfg.enabled_roles.length > 0
          ? currentCfg.enabled_roles
          : baseRoles.map((r) => r.key)
      );
      if (input.includeVice2) prevSet.add("vice_presidente_2");
      else prevSet.delete("vice_presidente_2");
      enabledRoles = Array.from(prevSet);
    } else {
      enabledRoles =
        currentCfg.enabled_roles && currentCfg.enabled_roles.length > 0
          ? currentCfg.enabled_roles
          : baseRoles.map((r) => r.key);
    }

    const nextCfg: PlenaryElectionConfig = {
      target_biennium: input.targetBiennium ?? currentCfg.target_biennium ?? "2027-2028",
      include_vice_2: enabledRoles.includes("vice_presidente_2"),
      enabled_roles: enabledRoles,
      pre_posse_checks: { ...(currentCfg.pre_posse_checks || {}) },
      roll_call_open: currentCfg.roll_call_open,
      roll_call_started_at: currentCfg.roll_call_started_at,
    };

    if (input.councilorId && input.checkPatch && nextCfg.pre_posse_checks) {
      nextCfg.pre_posse_checks[input.councilorId] = {
        ...(nextCfg.pre_posse_checks[input.councilorId] || {}),
        ...input.checkPatch,
      };
    }

    const { error } = await admin
      .from("plenary_sessions")
      .update({ election_config: nextCfg })
      .eq("id", sessionId);

    if (error) return { success: false, error: error.message };

    // Sincroniza itens pendentes da pauta de eleição (turn_number = 1) com os cargos ativos
    if (input.includeVice2 !== undefined || input.enabledRoles !== undefined) {
      const { data: existingAgenda } = await admin
        .from("plenary_agenda_items")
        .select("id, code_label, voting_status, order_index, turn_number")
        .eq("session_id", sessionId)
        .eq("item_kind", "eleicao_cargo")
        .eq("turn_number", 1);

      const currentItems = existingAgenda ?? [];
      const absNeeded = getQuorumThresholds(Number(legRow?.total_seats || 15)).absoluteMajority;

      // Remove cargos desabilitados que ainda estejam pendentes
      const disabledRoles = (Object.keys(MESA_ROLE_LABELS) as ChamberMesaRole[]).filter(
        (rk) => !enabledRoles.includes(rk)
      );
      for (const rk of disabledRoles) {
        const labelCandidate = getMesaRoleLabel(rk, govCfg);
        const stdCandidate = MESA_ROLE_LABELS[rk];
        const match = currentItems.find(
          (it: any) =>
            it.voting_status === "pending" &&
            (String(it.code_label).includes(labelCandidate) ||
              String(it.code_label).includes(stdCandidate))
        );
        if (match?.id) {
          await admin.from("plenary_agenda_items").delete().eq("id", match.id);
        }
      }

      // Garante criação dos cargos habilitados ausentes
      let maxOrder = currentItems.reduce(
        (acc: number, it: any) => Math.max(acc, Number(it.order_index || 0)),
        0
      );
      for (const rk of enabledRoles) {
        const labelCandidate = getMesaRoleLabel(rk, govCfg);
        const stdCandidate = MESA_ROLE_LABELS[rk];
        const exists = currentItems.some(
          (it: any) =>
            String(it.code_label).includes(labelCandidate) ||
            String(it.code_label).includes(stdCandidate)
        );
        if (!exists) {
          maxOrder += 1;
          await admin.from("plenary_agenda_items").insert({
            session_id: sessionId,
            chamber_organization_id: session.chamber_organization_id,
            order_index: maxOrder,
            phase: "eleicao_mesa",
            item_kind: "eleicao_cargo",
            code_label: `Eleição — ${labelCandidate}`,
            title: `Eleição para ${labelCandidate} (${nextCfg.target_biennium})`,
            summary: `Escrutínio secreto cargo a cargo: 1º Escrutínio exige Maioria Absoluta (${absNeeded} votos); eventual 2º Escrutínio disputa os 2 mais votados por Maioria Simples, desempatando pelo vereador mais idoso.`,
            quorum_rule: "maioria_absoluta",
            voting_mode: "secreta",
            turn_number: 1,
            voting_status: "pending",
          });
        }
      }
    }

    await broadcastPlenaryEvent(sessionId, "election_config_updated");
    return { success: true, electionConfig: nextCfg };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao atualizar dossiê pré-posse." };
  }
}

export async function registerMesaCandidateAction(
  sessionId: string,
  input: {
    mesaRole: ChamberMesaRole;
    councilorId: string;
    agendaItemId?: string;
    roundNumber?: 1 | 2;
  }
) {
  try {
    const { admin, session } = await requireChamberControlForSession(sessionId);
    const cfg = (session.election_config as PlenaryElectionConfig) || {};
    const targetBiennium = cfg.target_biennium || "2027-2028";

    const [{ data: govCfgRow }, { data: priorTerms }] = await Promise.all([
      admin
        .from("chamber_governance_configs")
        .select("*")
        .eq("organization_id", session.chamber_organization_id)
        .maybeSingle(),
      admin
        .from("chamber_mesa_terms")
        .select("biennium, mesa_role, status")
        .eq("chamber_organization_id", session.chamber_organization_id)
        .eq("councilor_id", input.councilorId)
        .eq("mesa_role", input.mesaRole)
        .neq("biennium", targetBiennium)
        .in("status", ["active", "ended"]),
    ]);

    const govCfg = (govCfgRow as ChamberGovernanceConfig | null) ?? null;
    const allowReelection = Boolean(govCfg?.allow_mesa_reelection);
    const priorSameRole = !allowReelection ? priorTerms?.[0] ?? null : null;
    const isEligible = !priorSameRole;
    const ineligibilityReason = priorSameRole
      ? `Vedação regimental de reeleição imediata para o mesmo cargo (exerceu em ${priorSameRole.biennium}).`
      : null;

    let agendaId = input.agendaItemId || null;
    if (!agendaId) {
      const roleLabel = getMesaRoleLabel(input.mesaRole, govCfg);
      const stdLabel = MESA_ROLE_LABELS[input.mesaRole];
      const { data: candidateAgenda } = await admin
        .from("plenary_agenda_items")
        .select("id, code_label, turn_number")
        .eq("session_id", sessionId)
        .eq("item_kind", "eleicao_cargo")
        .eq("turn_number", input.roundNumber ?? 1)
        .is("deleted_at", null)
        .order("order_index", { ascending: true });
      const matchingItem = (candidateAgenda ?? []).find(
        (it: any) =>
          String(it.code_label).includes(roleLabel) ||
          String(it.code_label).includes(stdLabel)
      );
      agendaId = (matchingItem?.id as string | undefined) || null;
    }

    const { data, error } = await admin
      .from("plenary_mesa_candidates")
      .upsert(
        {
          session_id: sessionId,
          agenda_item_id: agendaId,
          chamber_organization_id: session.chamber_organization_id,
          biennium: targetBiennium,
          mesa_role: input.mesaRole,
          round_number: input.roundNumber ?? 1,
          councilor_id: input.councilorId,
          is_eligible: isEligible,
          ineligibility_reason: ineligibilityReason,
        },
        { onConflict: "session_id,mesa_role,round_number,councilor_id" }
      )
      .select("*")
      .single();

    if (error) return { success: false, error: error.message };
    await broadcastPlenaryEvent(sessionId, "mesa_candidate_registered");
    return {
      success: true,
      candidate: data as PlenaryMesaCandidate,
      warning: ineligibilityReason,
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao registrar candidatura." };
  }
}

export async function removeMesaCandidateAction(candidateId: string) {
  if (!UUID_REGEX.test(candidateId)) return { success: false, error: "Candidatura inválida." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: row } = await admin
    .from("plenary_mesa_candidates")
    .select("session_id, agenda_item_id, mesa_role, councilor_id")
    .eq("id", candidateId)
    .maybeSingle();
  if (!row) return { success: false, error: "Candidatura não encontrada." };

  try {
    const { user, session } = await requireChamberControlForSession(row.session_id as string);
    if (row.agenda_item_id) {
      const { data: ag } = await admin
        .from("plenary_agenda_items")
        .select("voting_status")
        .eq("id", row.agenda_item_id)
        .maybeSingle();
      if (ag && ag.voting_status !== "pending") {
        return {
          success: false,
          error: "Não é possível remover candidatura após o início ou encerramento da votação deste cargo.",
        };
      }
    }

    await admin.from("plenary_mesa_candidates").delete().eq("id", candidateId);
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId: session.id,
      entityType: "plenary_mesa_candidate",
      entityId: candidateId,
      entityLabel: String(row.mesa_role),
      action: "soft_deleted",
      summary: `Candidatura removida do cargo ${row.mesa_role}.`,
      actorUserId: user.id,
    });
    await broadcastPlenaryEvent(row.session_id as string, "mesa_candidate_removed");
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao remover candidatura." };
  }
}

export async function advanceMesaSecondRoundAction(sessionId: string, mesaRole: ChamberMesaRole) {
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);
    const [{ data: r1Cands }, { data: govCfgRow }] = await Promise.all([
      admin
        .from("plenary_mesa_candidates")
        .select("*")
        .eq("session_id", sessionId)
        .eq("mesa_role", mesaRole)
        .eq("round_number", 1)
        .order("votes_received", { ascending: false }),
      admin
        .from("chamber_governance_configs")
        .select("*")
        .eq("organization_id", session.chamber_organization_id)
        .maybeSingle(),
    ]);

    const topTwo = (r1Cands ?? []).slice(0, 2);
    if (topTwo.length < 2) {
      return { success: false, error: "São necessários ao menos 2 candidatos apurados no 1º Escrutínio." };
    }

    const roleLabel = getMesaRoleLabel(mesaRole, (govCfgRow as ChamberGovernanceConfig | null) ?? null);
    const cfg = (session.election_config as PlenaryElectionConfig) || {};
    const targetBiennium = cfg.target_biennium || "2027-2028";
    const { data: maxOrder } = await admin
      .from("plenary_agenda_items")
      .select("order_index")
      .eq("session_id", sessionId)
      .is("deleted_at", null)
      .order("order_index", { ascending: false })
      .limit(1);

    const { data: itemR2, error: itemErr } = await admin
      .from("plenary_agenda_items")
      .insert({
        session_id: sessionId,
        chamber_organization_id: session.chamber_organization_id,
        order_index: (maxOrder?.[0]?.order_index ?? 0) + 1,
        phase: "eleicao_mesa",
        item_kind: "eleicao_cargo",
        code_label: `Eleição (2º Escrutínio) — ${roleLabel}`,
        title: `2º Escrutínio para ${roleLabel} (${targetBiennium})`,
        summary:
          "Disputa entre os 2 candidatos mais votados do 1º Escrutínio (Maioria Simples; desempate automático pelo vereador mais idoso — RI Art. 8º §§ 1º e 2º).",
        quorum_rule: "maioria_simples",
        voting_mode: "secreta",
        turn_number: 2,
        voting_status: "voting_open",
        opened_at: new Date().toISOString(),
        updated_by: user.id,
      })
      .select("*")
      .single();

    if (itemErr || !itemR2) {
      return { success: false, error: itemErr?.message || "Erro ao criar item do 2º escrutínio." };
    }

    await admin.from("plenary_mesa_candidates").upsert(
      topTwo.map((c) => ({
        session_id: sessionId,
        agenda_item_id: itemR2.id,
        chamber_organization_id: session.chamber_organization_id,
        biennium: targetBiennium,
        mesa_role: mesaRole,
        round_number: 2,
        councilor_id: c.councilor_id,
        is_eligible: true,
        votes_received: 0,
        is_winner: false,
      })),
      { onConflict: "session_id,mesa_role,round_number,councilor_id" }
    );

    await admin
      .from("plenary_sessions")
      .update({
        active_agenda_item_id: itemR2.id,
        status: "in_voting",
        display_mode: "eleicao_mesa",
        updated_by: user.id,
      })
      .eq("id", sessionId);

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "plenary_agenda_item",
      entityId: String(itemR2.id),
      entityLabel: roleLabel,
      action: "created",
      summary: `2º Escrutínio aberto para ${roleLabel}.`,
      actorUserId: user.id,
    });

    await broadcastPlenaryEvent(sessionId, "mesa_second_round_opened");
    return { success: true, agendaItem: itemR2 as PlenaryAgendaItem };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao abrir 2º escrutínio." };
  }
}

export async function consolidateMesaWinnerAction(sessionId: string, mesaRole: ChamberMesaRole) {
  try {
    const { user, admin, session } = await requireChamberControlForSession(sessionId);
    const { data: winner } = await admin
      .from("plenary_mesa_candidates")
      .select("*")
      .eq("session_id", sessionId)
      .eq("mesa_role", mesaRole)
      .eq("is_winner", true)
      .order("round_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!winner) {
      return { success: false, error: "Nenhum vencedor proclamado ainda para este cargo." };
    }

    const cfg = (session.election_config as PlenaryElectionConfig) || {};
    const biennium = cfg.target_biennium || "2027-2028";
    const { startsOn, endsOn } = parseTermPeriodBounds(biennium);
    const today = new Date().toISOString().slice(0, 10);
    const termStatus = startsOn > today ? "scheduled" : "active";

    const { error } = await admin.from("chamber_mesa_terms").upsert(
      {
        chamber_organization_id: session.chamber_organization_id,
        legislature_id: session.legislature_id,
        councilor_id: winner.councilor_id,
        biennium,
        mesa_role: mesaRole,
        starts_on: startsOn,
        ends_on: endsOn,
        status: termStatus,
        commands_full_structure: mesaRole === "presidente",
        notes: `Eleito na sessão plenária ${session.title} (${winner.votes_received} votos${winner.tiebreak_by_age ? "; desempate por idade RI Art. 8º § 2º" : ""}).`,
        updated_by: user.id,
        deleted_at: null,
        deleted_by: null,
        delete_reason: null,
      },
      { onConflict: "legislature_id,biennium,mesa_role" }
    );

    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: session.chamber_organization_id,
      organizationId: session.chamber_organization_id,
      sessionId,
      entityType: "mesa_term",
      entityId: String(winner.councilor_id),
      entityLabel: `${mesaRole} (${biennium})`,
      action: "consolidated",
      summary: `Mandato da Mesa Diretora consolidado para ${mesaRole} (${biennium}).`,
      afterSnapshot: { councilor_id: winner.councilor_id, biennium, mesa_role: mesaRole, status: termStatus },
      actorUserId: user.id,
    });

    revalidatePath("/legislativo/vereadores");
    revalidatePath("/legislativo/historico");
    await broadcastPlenaryEvent(sessionId, "mesa_term_consolidated");
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao consolidar mandato." };
  }
}
