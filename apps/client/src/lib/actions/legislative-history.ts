"use server";

import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import type {
  ChamberBookEntry,
  ChamberGovernanceContext,
  LegislativeHistoryEntityType,
  LegislativeHistoryEvent,
  PlenaryAgendaItem,
  PlenaryAttendance,
  PlenaryDiscussionNote,
  PlenarySession,
  PlenarySpeaker,
  PlenaryVote,
} from "@gabinete360/types";
import { createClient } from "../supabase/server";
import { recordLegislativeHistory, resolveChamberOrgId } from "../legislative/history";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

export interface TrashCandidateItem {
  entityType: LegislativeHistoryEntityType;
  entityId: string;
  label: string;
  subtitle: string;
  deletedAt: string | null;
  deleteReason: string | null;
  extraPath?: string;
}

export async function getLegislativeHistoryOverviewAction(
  organizationId: string,
  filters?: {
    entityType?: string;
    action?: string;
    sessionId?: string;
    search?: string;
    limit?: number;
  }
): Promise<{
  success: boolean;
  error?: string;
  chamberId?: string;
  chamberName?: string;
  canControl?: boolean;
  events?: LegislativeHistoryEvent[];
  sessions?: Array<
    PlenarySession & {
      agendaCount: number;
      discussionCount: number;
      approvedCount: number;
    }
  >;
  trashItems?: TrashCandidateItem[];
}> {
  if (!UUID_REGEX.test(organizationId)) {
    return { success: false, error: "Organização inválida." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const admin = getAdminSupabase() ?? supabase;
  const { data: govData } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const gov = govData as ChamberGovernanceContext | null;
  if (!gov?.authorized) {
    return { success: false, error: "Sem permissão nesta organização." };
  }

  const chamberId = gov.chamber?.id || (await resolveChamberOrgId(admin, organizationId));
  const { data: canControl } = await supabase.rpc("can_control_chamber_plenary", {
    p_chamber_org_id: chamberId,
    p_user_id: user.id,
  });

  const limit = Math.min(Math.max(20, filters?.limit ?? 120), 300);
  let eventsQuery = admin
    .from("legislative_history_events")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);

  eventsQuery =
    gov.organization_kind === "chamber"
      ? eventsQuery.or(`organization_id.eq.${organizationId},chamber_organization_id.eq.${chamberId}`)
      : eventsQuery.eq("organization_id", organizationId);

  if (filters?.entityType && filters.entityType !== "all") {
    eventsQuery = eventsQuery.eq("entity_type", filters.entityType);
  }
  if (filters?.action && filters.action !== "all") {
    eventsQuery = eventsQuery.eq("action", filters.action);
  }
  if (filters?.sessionId && UUID_REGEX.test(filters.sessionId)) {
    eventsQuery = eventsQuery.eq("session_id", filters.sessionId);
  }
  if (filters?.search?.trim()) {
    const q = filters.search.trim().replace(/[%_]/g, "");
    eventsQuery = eventsQuery.or(`summary.ilike.%${q}%,entity_label.ilike.%${q}%,actor_name.ilike.%${q}%`);
  }

  const [
    eventsRes,
    sessionsRes,
    agendaAllRes,
    notesRes,
    deletedSessionsRes,
    deletedAgendaRes,
    deletedLegRes,
    deletedAmendRes,
    deletedProtRes,
    deletedRecRes,
    deletedBookRes,
    deletedCouncRes,
    deletedMesaRes,
    deletedLegisRes,
    archivedNormsRes,
  ] = await Promise.all([
    eventsQuery,
    admin
      .from("plenary_sessions")
      .select("*")
      .eq("chamber_organization_id", chamberId)
      .order("scheduled_for", { ascending: false })
      .limit(80),
    admin
      .from("plenary_agenda_items")
      .select("id, session_id, voting_status, deleted_at")
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null),
    admin
      .from("plenary_discussion_notes")
      .select("id, session_id")
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null),
    admin
      .from("plenary_sessions")
      .select("id, title, session_type, session_number, session_year, deleted_at, delete_reason")
      .eq("chamber_organization_id", chamberId)
      .not("deleted_at", "is", null)
      .limit(40),
    admin
      .from("plenary_agenda_items")
      .select("id, code_label, title, session_id, deleted_at, delete_reason")
      .eq("chamber_organization_id", chamberId)
      .not("deleted_at", "is", null)
      .limit(40),
    admin
      .from("legislative_items")
      .select("id, type, number, year, title, deleted_at, delete_reason")
      .eq("organization_id", organizationId)
      .not("deleted_at", "is", null)
      .limit(40),
    admin
      .from("parliamentary_amendments")
      .select("id, amendment_number, fiscal_year, title, deleted_at, delete_reason")
      .eq("organization_id", organizationId)
      .not("deleted_at", "is", null)
      .limit(40),
    admin
      .from("document_protocols")
      .select("id, protocol_number, channel, deleted_at, delete_reason")
      .eq("organization_id", organizationId)
      .not("deleted_at", "is", null)
      .limit(40),
    admin
      .from("smart_recipients")
      .select("id, name, institution, deleted_at, delete_reason")
      .eq("organization_id", organizationId)
      .not("deleted_at", "is", null)
      .limit(40),
    admin
      .from("chamber_book_entries")
      .select("id, book_code, entry_number, entry_year, title, deleted_at, delete_reason")
      .eq("chamber_organization_id", chamberId)
      .not("deleted_at", "is", null)
      .limit(40),
    admin
      .from("chamber_councilors")
      .select("id, parliamentary_name, party, deleted_at, delete_reason")
      .eq("chamber_organization_id", chamberId)
      .not("deleted_at", "is", null)
      .limit(40),
    admin
      .from("chamber_mesa_terms")
      .select("id, mesa_role, biennium, deleted_at, delete_reason")
      .eq("chamber_organization_id", chamberId)
      .not("deleted_at", "is", null)
      .limit(40),
    admin
      .from("chamber_legislatures")
      .select("id, name, starts_on, ends_on, deleted_at, delete_reason")
      .eq("chamber_organization_id", chamberId)
      .not("deleted_at", "is", null)
      .limit(20),
    admin
      .from("norm_documents")
      .select("id, norm_code, norm_number, norm_year, title, updated_at")
      .eq("organization_id", chamberId)
      .eq("is_active", false)
      .limit(30),
  ]);

  const agendaBySession = new Map<string, { total: number; approved: number }>();
  for (const row of agendaAllRes.data ?? []) {
    const sid = String(row.session_id);
    const prev = agendaBySession.get(sid) ?? { total: 0, approved: 0 };
    prev.total += 1;
    if (row.voting_status === "approved") prev.approved += 1;
    agendaBySession.set(sid, prev);
  }

  const notesBySession = new Map<string, number>();
  for (const row of notesRes.data ?? []) {
    const sid = String(row.session_id);
    notesBySession.set(sid, (notesBySession.get(sid) ?? 0) + 1);
  }

  const sessions = ((sessionsRes.data ?? []) as PlenarySession[]).map((s) => {
    const ag = agendaBySession.get(s.id) ?? { total: 0, approved: 0 };
    return {
      ...s,
      agendaCount: ag.total,
      approvedCount: ag.approved,
      discussionCount: notesBySession.get(s.id) ?? 0,
    };
  });

  const trashItems: TrashCandidateItem[] = [
    ...(deletedSessionsRes.data ?? []).map((s: any) => ({
      entityType: "plenary_session" as const,
      entityId: String(s.id),
      label: `Sessão ${s.session_number}/${s.session_year} — ${s.title}`,
      subtitle: "Sessão Plenária arquivada/excluída",
      deletedAt: s.deleted_at,
      deleteReason: s.delete_reason,
    })),
    ...(deletedAgendaRes.data ?? []).map((a: any) => ({
      entityType: "plenary_agenda_item" as const,
      entityId: String(a.id),
      label: `${a.code_label} — ${a.title}`,
      subtitle: "Item de Pauta do Plenário",
      deletedAt: a.deleted_at,
      deleteReason: a.delete_reason,
    })),
    ...(deletedLegRes.data ?? []).map((l: any) => ({
      entityType: "legislative_item" as const,
      entityId: String(l.id),
      label: `${l.number}/${l.year} — ${l.title}`,
      subtitle: "Propositura Legislativa",
      deletedAt: l.deleted_at,
      deleteReason: l.delete_reason,
    })),
    ...(deletedAmendRes.data ?? []).map((a: any) => ({
      entityType: "amendment" as const,
      entityId: String(a.id),
      label: `Emenda ${a.amendment_number}/${a.fiscal_year} — ${a.title}`,
      subtitle: "Emenda Impositiva",
      deletedAt: a.deleted_at,
      deleteReason: a.delete_reason,
    })),
    ...(deletedProtRes.data ?? []).map((p: any) => ({
      entityType: "protocol" as const,
      entityId: String(p.id),
      label: p.protocol_number || `Protocolo (${p.channel})`,
      subtitle: "Protocolo de Encaminhamento",
      deletedAt: p.deleted_at,
      deleteReason: p.delete_reason,
    })),
    ...(deletedRecRes.data ?? []).map((r: any) => ({
      entityType: "recipient" as const,
      entityId: String(r.id),
      label: `${r.name} — ${r.institution}`,
      subtitle: "Destinatário Institucional",
      deletedAt: r.deleted_at,
      deleteReason: r.delete_reason,
    })),
    ...(deletedBookRes.data ?? []).map((b: any) => ({
      entityType: "book_entry" as const,
      entityId: String(b.id),
      label: `Assento nº ${b.entry_number}/${b.entry_year} — ${b.title}`,
      subtitle: `Livro Oficial (${b.book_code})`,
      deletedAt: b.deleted_at,
      deleteReason: b.delete_reason,
    })),
    ...(deletedCouncRes.data ?? []).map((c: any) => ({
      entityType: "councilor" as const,
      entityId: String(c.id),
      label: `${c.parliamentary_name}${c.party ? ` (${c.party})` : ""}`,
      subtitle: "Cadastro de Vereador",
      deletedAt: c.deleted_at,
      deleteReason: c.delete_reason,
    })),
    ...(deletedMesaRes.data ?? []).map((m: any) => ({
      entityType: "mesa_term" as const,
      entityId: String(m.id),
      label: `${m.mesa_role} — ${m.biennium}`,
      subtitle: "Mandato da Mesa Diretora",
      deletedAt: m.deleted_at,
      deleteReason: m.delete_reason,
    })),
    ...(deletedLegisRes.data ?? []).map((lg: any) => ({
      entityType: "legislature" as const,
      entityId: String(lg.id),
      label: `${lg.name} (${lg.starts_on} a ${lg.ends_on})`,
      subtitle: "Legislatura da Câmara",
      deletedAt: lg.deleted_at,
      deleteReason: lg.delete_reason,
    })),
    ...(archivedNormsRes.data ?? []).map((n: any) => ({
      entityType: "norm_document" as const,
      entityId: String(n.id),
      label: `${n.norm_code} nº ${n.norm_number}/${n.norm_year} — ${n.title}`,
      subtitle: "Norma Viva arquivada",
      deletedAt: n.updated_at,
      deleteReason: "Norma arquivada",
    })),
  ];

  return {
    success: true,
    chamberId,
    chamberName: gov.chamber?.name || "Câmara Municipal",
    canControl: Boolean(canControl || gov.caller_can_manage_chamber),
    events: (eventsRes.data ?? []) as LegislativeHistoryEvent[],
    sessions,
    trashItems,
  };
}

export async function getSessionMemoryDossierAction(sessionId: string): Promise<{
  success: boolean;
  error?: string;
  session?: PlenarySession;
  chamberName?: string;
  attendance?: Array<PlenaryAttendance & { parliamentary_name?: string; party?: string | null }>;
  agendaItems?: PlenaryAgendaItem[];
  votes?: PlenaryVote[];
  discussionNotes?: PlenaryDiscussionNote[];
  speakers?: PlenarySpeaker[];
  bookEntries?: ChamberBookEntry[];
  historyEvents?: LegislativeHistoryEvent[];
}> {
  if (!UUID_REGEX.test(sessionId)) return { success: false, error: "Sessão inválida." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const admin = getAdminSupabase() ?? supabase;
  const { data: session } = await admin
    .from("plenary_sessions")
    .select("*")
    .eq("id", sessionId)
    .maybeSingle();

  if (!session) return { success: false, error: "Sessão plenária não encontrada." };

  const chamberOrgId = String(session.chamber_organization_id);
  const { data: canAccess } = await supabase.rpc("can_access_chamber_plenary", {
    p_chamber_org_id: chamberOrgId,
    p_user_id: user.id,
  });
  if (!canAccess) return { success: false, error: "Sem permissão nesta Câmara." };

  const [orgRes, councilorsRes, attRes, agRes, votesRes, notesRes, spkRes, booksRes, histRes] =
    await Promise.all([
      admin.from("organizations").select("name").eq("id", chamberOrgId).maybeSingle(),
      admin.from("chamber_councilors").select("id, parliamentary_name, party").eq("chamber_organization_id", chamberOrgId),
      admin.from("plenary_attendance").select("*").eq("session_id", sessionId),
      admin.from("plenary_agenda_items").select("*").eq("session_id", sessionId).order("order_index", { ascending: true }),
      admin.from("plenary_votes").select("*").eq("session_id", sessionId),
      admin.from("plenary_discussion_notes").select("*").eq("session_id", sessionId).is("deleted_at", null).order("created_at", { ascending: true }),
      admin.from("plenary_speakers").select("*").eq("session_id", sessionId).order("order_index", { ascending: true }),
      admin.from("chamber_book_entries").select("*").eq("session_id", sessionId).is("deleted_at", null).order("created_at", { ascending: false }),
      admin.from("legislative_history_events").select("*").eq("session_id", sessionId).order("created_at", { ascending: false }).limit(200),
    ]);

  const cMap = new Map(
    (councilorsRes.data ?? []).map((c: any) => [String(c.id), c as { parliamentary_name: string; party: string | null }])
  );

  return {
    success: true,
    session: session as PlenarySession,
    chamberName: (orgRes.data?.name as string | undefined) || "Câmara Municipal",
    attendance: ((attRes.data ?? []) as PlenaryAttendance[]).map((a) => ({
      ...a,
      parliamentary_name: cMap.get(a.councilor_id)?.parliamentary_name,
      party: cMap.get(a.councilor_id)?.party ?? null,
    })),
    agendaItems: (agRes.data ?? []) as PlenaryAgendaItem[],
    votes: (votesRes.data ?? []) as PlenaryVote[],
    discussionNotes: (notesRes.data ?? []) as PlenaryDiscussionNote[],
    speakers: (spkRes.data ?? []) as PlenarySpeaker[],
    bookEntries: (booksRes.data ?? []) as ChamberBookEntry[],
    historyEvents: (histRes.data ?? []) as LegislativeHistoryEvent[],
  };
}

export async function restoreLegislativeEntityAction(
  organizationId: string,
  entityType: LegislativeHistoryEntityType,
  entityId: string,
  reason?: string
): Promise<{ success: boolean; error?: string }> {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(entityId)) {
    return { success: false, error: "Identificadores inválidos." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const chamberId = await resolveChamberOrgId(admin, organizationId);
  const { data: canAdmin } = await supabase.rpc("can_admin_legislative_org", {
    p_org_id: chamberId,
    p_user_id: user.id,
  });
  const { data: canOrgAdmin } =
    chamberId !== organizationId
      ? await supabase.rpc("can_admin_legislative_org", {
          p_org_id: organizationId,
          p_user_id: user.id,
        })
      : { data: false };

  if (!canAdmin && !canOrgAdmin) {
    return { success: false, error: "Somente Presidência, Secretaria ou Chefia podem restaurar registros." };
  }

  let tableName = "";
  let orgColumn = "organization_id";
  let targetOrgId = organizationId;
  let patch: Record<string, unknown> = {
    deleted_at: null,
    deleted_by: null,
    delete_reason: null,
    updated_by: user.id,
  };
  let sessionId: string | null = null;
  let label = entityId;

  switch (entityType) {
    case "plenary_session":
      tableName = "plenary_sessions";
      orgColumn = "chamber_organization_id";
      targetOrgId = chamberId;
      sessionId = entityId;
      label = "Sessão Plenária";
      break;
    case "plenary_agenda_item":
      tableName = "plenary_agenda_items";
      orgColumn = "chamber_organization_id";
      targetOrgId = chamberId;
      label = "Matéria da Pauta";
      break;
    case "legislative_item":
      tableName = "legislative_items";
      label = "Propositura";
      break;
    case "amendment":
      tableName = "parliamentary_amendments";
      label = "Emenda Impositiva";
      break;
    case "protocol":
      tableName = "document_protocols";
      label = "Protocolo";
      break;
    case "recipient":
      tableName = "smart_recipients";
      patch = { ...patch, is_active: true };
      label = "Destinatário";
      break;
    case "book_entry":
      tableName = "chamber_book_entries";
      orgColumn = "chamber_organization_id";
      targetOrgId = chamberId;
      label = "Assento em Livro Oficial";
      break;
    case "councilor":
      tableName = "chamber_councilors";
      orgColumn = "chamber_organization_id";
      targetOrgId = chamberId;
      patch = { ...patch, mandate_status: "titular" };
      label = "Vereador";
      break;
    case "mesa_term":
      tableName = "chamber_mesa_terms";
      orgColumn = "chamber_organization_id";
      targetOrgId = chamberId;
      label = "Mandato da Mesa Diretora";
      break;
    case "legislature":
      tableName = "chamber_legislatures";
      orgColumn = "chamber_organization_id";
      targetOrgId = chamberId;
      label = "Legislatura";
      break;
    case "norm_document":
      tableName = "norm_documents";
      orgColumn = "organization_id";
      targetOrgId = chamberId;
      patch = { is_active: true };
      label = "Norma Viva";
      break;
    default:
      return { success: false, error: "Tipo de registro não suportado para restauração." };
  }

  const { data: existing } = await admin
    .from(tableName)
    .select("*")
    .eq("id", entityId)
    .eq(orgColumn, targetOrgId)
    .maybeSingle();

  if (!existing) {
    return { success: false, error: "Registro excluído não encontrado nesta organização." };
  }

  if (existing.session_id) sessionId = String(existing.session_id);
  label =
    (existing.title as string | undefined) ||
    (existing.parliamentary_name as string | undefined) ||
    (existing.name as string | undefined) ||
    (existing.protocol_number as string | undefined) ||
    label;

  if (entityType === "book_entry") {
    const wasSigned = Boolean(existing.signed_at || existing.signed_by || existing.status === "rectified");
    patch = { ...patch, status: wasSigned ? "signed" : "draft" };
  }
  if (entityType === "councilor") {
    patch = { ...patch, is_voting_active: Boolean(existing.user_id) };
  }

  const { error } = await admin
    .from(tableName)
    .update(patch)
    .eq("id", entityId)
    .eq(orgColumn, targetOrgId);

  if (error) return { success: false, error: error.message };

  await recordLegislativeHistory(admin, {
    chamberOrganizationId: chamberId,
    organizationId,
    sessionId,
    entityType,
    entityId,
    entityLabel: label,
    action: "restored",
    summary: `Registro restaurado: ${label}`,
    reason: reason?.trim() || "Restaurado pelo painel administrativo/histórico.",
    beforeSnapshot: { deleted_at: existing.deleted_at ?? null, is_active: existing.is_active ?? true },
    afterSnapshot: patch,
    actorUserId: user.id,
  });

  revalidatePath("/legislativo");
  revalidatePath("/legislativo/historico");
  revalidatePath("/legislativo/plenario");
  revalidatePath("/legislativo/livros");
  revalidatePath("/legislativo/vereadores");
  revalidatePath("/legislativo/emendas");
  revalidatePath("/legislativo/protocolos");
  revalidatePath("/legislativo/destinatarios");
  revalidatePath("/normas");

  return { success: true };
}
