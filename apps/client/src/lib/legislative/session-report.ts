import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ChamberBookEntry,
  ChamberCouncilor,
  ChamberGovernanceConfig,
  ChamberLegislature,
  ChamberMesaTerm,
  LegislativeHistoryEvent,
  PlenaryAgendaItem,
  PlenaryAttendance,
  PlenaryDiscussionNote,
  PlenarySession,
  PlenarySpeaker,
  PlenaryVote,
} from "@gabinete360/types";
import {
  PLENARY_AGENDA_KIND_LABELS,
  PLENARY_SESSION_TYPE_LABELS,
  PLENARY_SPEECH_PRESETS,
  getMesaRoleLabel,
  getQuorumThresholds,
  sortCouncilorsForSeats,
} from "./plenary-rules";
import { escapeHtml } from "../security/sanitize";
import { buildOfficialPdfBuffer } from "../signature/pdf-artifact";

export interface SessionReportAttendanceEntry {
  councilorId: string;
  seatNumber: number | null;
  councilorName: string;
  party: string | null;
  status: PlenaryAttendance["status"];
  arrivalPhase: string | null;
  checkedInVia: string | null;
  checkedInAt: string | null;
  verifiedDeviceLabel: string | null;
  verifiedIp: string | null;
  notes: string | null;
}

export interface SessionReportAgendaEntry {
  id: string;
  orderIndex: number;
  phase: string;
  itemKind: string;
  codeLabel: string;
  title: string;
  summary: string;
  authorName: string | null;
  quorumRule: string;
  votingMode: string;
  votingStatus: string;
  votesYes: number;
  votesNo: number;
  votesAbstain: number;
  votesImpeded: number;
  resultNotes: string | null;
  discussionSummary: string | null;
  approvedAmendmentsSummary: string | null;
  deliberationOutcomeText: string | null;
  nominalVotes: Array<{
    councilorName: string;
    party: string | null;
    choice: string;
    receiptHash: string;
    isTiebreak: boolean;
  }> | null;
  secretReceiptsCount: number | null;
}

export interface SessionOfficialReportPayload {
  schemaVersion: "g360.session_report.v1";
  generatedAt: string;
  chamber: {
    id: string;
    name: string;
    slug: string;
    municipality: string | null;
    state: string | null;
    legislatureName: string | null;
    totalSeats: number;
  };
  session: {
    id: string;
    title: string;
    sessionType: string;
    sessionTypeLabel: string;
    sessionNumber: number;
    sessionYear: number;
    status: string;
    currentPhase: string;
    isSecretSession: boolean;
    scheduledFor: string;
    openedAt: string | null;
    closedAt: string | null;
    presidingCouncilorName: string | null;
    requireLivePinToVote: boolean;
  };
  mesaOfficers: Array<{
    role: string;
    roleLabel: string;
    councilorName: string;
    party: string | null;
  }>;
  quorumSummary: {
    presentCount: number;
    absentCount: number;
    licensedCount: number;
    impededCount: number;
    totalSeats: number;
    oneThird: number;
    absoluteMajority: number;
    twoThirds: number;
    pinVerifiedCount: number;
    portalVerifiedCount: number;
    mesaVerifiedCount: number;
    breakdownByPhase: Record<string, number>;
  };
  attendance: SessionReportAttendanceEntry[];
  executiveMemory: {
    sessionSummary: string | null;
    approvedDecisionsSummary: string | null;
  };
  agendaItems: SessionReportAgendaEntry[];
  speakers: Array<{
    speakerName: string;
    speechKind: string;
    speechKindLabel: string;
    status: string;
    topic: string | null;
    speechSummary: string | null;
    highlights: string | null;
    allocatedSeconds: number;
    startedAt: string | null;
    endedAt: string | null;
  }>;
  discussionNotes: Array<{
    noteType: string;
    speakerName: string | null;
    title: string | null;
    content: string;
    isApprovedResolution: boolean;
    createdAt: string;
  }>;
  bookEntries: Array<{
    id: string;
    bookCode: string;
    entryNumber: number;
    entryYear: number;
    title: string;
    status: string;
    recordedOn: string;
  }>;
  auditTimeline: Array<{
    action: string;
    entityType: string;
    entityLabel: string | null;
    summary: string;
    actorName: string | null;
    actorRole: string | null;
    createdAt: string;
  }>;
  reportHash: string;
}

const VOTING_STATUS_LABELS: Record<string, string> = {
  pending: "Aguardando pauta",
  in_discussion: "Em discussão",
  voting_open: "Votação aberta",
  awaiting_tiebreak: "Aguardando desempate",
  approved: "Aprovada",
  rejected: "Rejeitada",
  withdrawn: "Retirada de pauta",
  deferred_vista: "Vista concedida",
};

const CHOICE_LABELS: Record<string, string> = {
  sim: "SIM",
  nao: "NÃO",
  abstencao: "ABSTENÇÃO",
  impedido: "IMPEDIDO",
};

export async function buildSessionOfficialReport(
  admin: SupabaseClient,
  sessionId: string
): Promise<SessionOfficialReportPayload | null> {
  const { data: sessionRow } = await admin
    .from("plenary_sessions")
    .select("*")
    .eq("id", sessionId)
    .maybeSingle();

  if (!sessionRow) return null;
  const session = sessionRow as PlenarySession;
  const chamberOrgId = String(session.chamber_organization_id);

  const [
    orgRes,
    legRes,
    govRes,
    councilorsRes,
    mesaRes,
    attRes,
    agendaRes,
    votesRes,
    receiptsRes,
    speakersRes,
    notesRes,
    booksRes,
    histRes,
  ] = await Promise.all([
    admin
      .from("organizations")
      .select("id, name, slug, municipality, state")
      .eq("id", chamberOrgId)
      .maybeSingle(),
    admin
      .from("chamber_legislatures")
      .select("*")
      .eq("id", session.legislature_id)
      .maybeSingle(),
    admin
      .from("chamber_governance_configs")
      .select("*")
      .eq("organization_id", chamberOrgId)
      .maybeSingle(),
    admin
      .from("chamber_councilors")
      .select("*")
      .eq("chamber_organization_id", chamberOrgId)
      .eq("legislature_id", session.legislature_id)
      .is("deleted_at", null),
    admin
      .from("chamber_mesa_terms")
      .select("*")
      .eq("chamber_organization_id", chamberOrgId)
      .eq("status", "active")
      .is("deleted_at", null),
    admin.from("plenary_attendance").select("*").eq("session_id", sessionId),
    admin
      .from("plenary_agenda_items")
      .select("*")
      .eq("session_id", sessionId)
      .is("deleted_at", null)
      .order("order_index", { ascending: true }),
    admin.from("plenary_votes").select("*").eq("session_id", sessionId),
    admin
      .from("plenary_secret_receipts")
      .select("id, agenda_item_id")
      .eq("session_id", sessionId),
    admin
      .from("plenary_speakers")
      .select("*")
      .eq("session_id", sessionId)
      .is("deleted_at", null)
      .order("order_index", { ascending: true }),
    admin
      .from("plenary_discussion_notes")
      .select("*")
      .eq("session_id", sessionId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true }),
    admin
      .from("chamber_book_entries")
      .select("id, book_code, entry_number, entry_year, title, status, recorded_on")
      .eq("session_id", sessionId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true }),
    admin
      .from("legislative_history_events")
      .select("action, entity_type, entity_label, summary, actor_name, actor_role, created_at")
      .eq("session_id", sessionId)
      .order("created_at", { ascending: false })
      .limit(120),
  ]);

  const councilors = sortCouncilorsForSeats((councilorsRes.data ?? []) as ChamberCouncilor[]);
  const councilorMap = new Map(councilors.map((c) => [c.id, c]));
  const legislature = (legRes.data ?? null) as ChamberLegislature | null;
  const govCfg = (govRes.data ?? null) as ChamberGovernanceConfig | null;
  const totalSeats = Number(legislature?.total_seats || 15);
  const thresholds = getQuorumThresholds(totalSeats);

  const attByCouncilor = new Map(
    ((attRes.data ?? []) as PlenaryAttendance[]).map((a) => [a.councilor_id, a])
  );

  const attendanceEntries: SessionReportAttendanceEntry[] = councilors.map((c) => {
    const a = attByCouncilor.get(c.id);
    return {
      councilorId: c.id,
      seatNumber: c.seat_number ?? null,
      councilorName: c.parliamentary_name,
      party: c.party ?? null,
      status: a?.status || "ausente",
      arrivalPhase: a?.arrival_phase ?? null,
      checkedInVia: a?.checked_in_via ?? null,
      checkedInAt: a?.checked_in_at ?? null,
      verifiedDeviceLabel: a?.verified_device_label ?? null,
      verifiedIp: a?.verified_ip ?? null,
      notes: a?.notes ?? null,
    };
  });

  // Garante inclusão caso algum vereador tenha sido registrado em presença e depois remanejado
  for (const a of (attRes.data ?? []) as PlenaryAttendance[]) {
    if (!councilorMap.has(a.councilor_id)) {
      attendanceEntries.push({
        councilorId: a.councilor_id,
        seatNumber: null,
        councilorName: "Parlamentar Vinculado",
        party: null,
        status: a.status,
        arrivalPhase: a.arrival_phase ?? null,
        checkedInVia: a.checked_in_via ?? null,
        checkedInAt: a.checked_in_at ?? null,
        verifiedDeviceLabel: a.verified_device_label ?? null,
        verifiedIp: a.verified_ip ?? null,
        notes: a.notes ?? null,
      });
    }
  }

  const breakdownByPhase: Record<string, number> = {};
  let presentCount = 0;
  let absentCount = 0;
  let licensedCount = 0;
  let impededCount = 0;
  let pinVerifiedCount = 0;
  let portalVerifiedCount = 0;
  let mesaVerifiedCount = 0;

  for (const row of attendanceEntries) {
    if (row.status === "presente") {
      presentCount += 1;
      const phaseKey = row.arrivalPhase || "nao_informada";
      breakdownByPhase[phaseKey] = (breakdownByPhase[phaseKey] || 0) + 1;
      if (row.checkedInVia === "pin" || row.checkedInVia === "terminal") pinVerifiedCount += 1;
      else if (row.checkedInVia === "portal") portalVerifiedCount += 1;
      else if (row.checkedInVia === "mesa") mesaVerifiedCount += 1;
    } else if (row.status === "licenciado") {
      licensedCount += 1;
    } else if (row.status === "impedido") {
      impededCount += 1;
    } else {
      absentCount += 1;
    }
  }

  const votesByItem = new Map<string, PlenaryVote[]>();
  for (const v of (votesRes.data ?? []) as PlenaryVote[]) {
    const arr = votesByItem.get(v.agenda_item_id) ?? [];
    arr.push(v);
    votesByItem.set(v.agenda_item_id, arr);
  }

  const receiptsByItem = new Map<string, number>();
  for (const r of (receiptsRes.data ?? []) as Array<{ id: string; agenda_item_id: string }>) {
    receiptsByItem.set(r.agenda_item_id, (receiptsByItem.get(r.agenda_item_id) || 0) + 1);
  }

  const agendaEntries: SessionReportAgendaEntry[] = ((agendaRes.data ?? []) as PlenaryAgendaItem[]).map(
    (it) => {
      const isSecret = it.voting_mode === "secreta";
      const itemVotes = votesByItem.get(it.id) ?? [];
      return {
        id: it.id,
        orderIndex: it.order_index,
        phase: it.phase,
        itemKind: it.item_kind,
        codeLabel: it.code_label,
        title: it.title,
        summary: it.summary,
        authorName: it.author_name ?? null,
        quorumRule: it.quorum_rule,
        votingMode: it.voting_mode,
        votingStatus: it.voting_status,
        votesYes: it.votes_yes,
        votesNo: it.votes_no,
        votesAbstain: it.votes_abstain,
        votesImpeded:
          it.votes_blocked ||
          itemVotes.filter((v) => v.choice === "impedido").length,
        resultNotes: it.result_notes ?? null,
        discussionSummary: it.discussion_summary ?? null,
        approvedAmendmentsSummary: it.approved_amendments_summary ?? null,
        deliberationOutcomeText: it.deliberation_outcome_text ?? null,
        nominalVotes: isSecret
          ? null
          : itemVotes.map((v) => ({
              councilorName:
                v.councilor_name_snapshot ||
                councilorMap.get(v.councilor_id)?.parliamentary_name ||
                "Vereador",
              party: v.party_snapshot ?? councilorMap.get(v.councilor_id)?.party ?? null,
              choice: v.choice,
              receiptHash: v.receipt_hash,
              isTiebreak: Boolean(v.is_tiebreak_vote),
            })),
        secretReceiptsCount: isSecret ? receiptsByItem.get(it.id) || 0 : null,
      };
    }
  );

  const mesaOfficers = ((mesaRes.data ?? []) as ChamberMesaTerm[]).map((m) => {
    const c = councilorMap.get(m.councilor_id);
    return {
      role: m.mesa_role,
      roleLabel: getMesaRoleLabel(m.mesa_role, govCfg),
      councilorName: c?.parliamentary_name || "Vereador",
      party: c?.party ?? null,
    };
  });

  const presiding = session.presiding_councilor_id
    ? councilorMap.get(session.presiding_councilor_id)?.parliamentary_name ?? null
    : mesaOfficers.find((m) => m.role === "presidente")?.councilorName ?? null;

  const generatedAt = new Date().toISOString();

  const corePayload = {
    schemaVersion: "g360.session_report.v1" as const,
    generatedAt,
    chamber: {
      id: chamberOrgId,
      name: (orgRes.data?.name as string | undefined) || "Câmara Municipal",
      slug: (orgRes.data?.slug as string | undefined) || "",
      municipality: (orgRes.data?.municipality as string | undefined) || null,
      state: (orgRes.data?.state as string | undefined) || null,
      legislatureName: legislature?.name ?? null,
      totalSeats,
    },
    session: {
      id: session.id,
      title: session.title,
      sessionType: session.session_type,
      sessionTypeLabel: PLENARY_SESSION_TYPE_LABELS[session.session_type] || session.session_type,
      sessionNumber: session.session_number,
      sessionYear: session.session_year,
      status: session.status,
      currentPhase: session.current_phase,
      isSecretSession: Boolean(session.is_secret_session),
      scheduledFor: session.scheduled_for,
      openedAt: session.opened_at ?? null,
      closedAt: session.closed_at ?? null,
      presidingCouncilorName: presiding,
      requireLivePinToVote: session.require_live_pin_to_vote !== false,
    },
    mesaOfficers,
    quorumSummary: {
      presentCount,
      absentCount,
      licensedCount,
      impededCount,
      totalSeats,
      oneThird: thresholds.oneThird,
      absoluteMajority: thresholds.absoluteMajority,
      twoThirds: thresholds.twoThirds,
      pinVerifiedCount,
      portalVerifiedCount,
      mesaVerifiedCount,
      breakdownByPhase,
    },
    attendance: attendanceEntries,
    executiveMemory: {
      sessionSummary: session.session_summary ?? null,
      approvedDecisionsSummary: session.approved_decisions_summary ?? null,
    },
    agendaItems: agendaEntries,
    speakers: ((speakersRes.data ?? []) as PlenarySpeaker[]).map((sp) => ({
      speakerName: sp.speaker_name,
      speechKind: sp.speech_kind,
      speechKindLabel: PLENARY_SPEECH_PRESETS[sp.speech_kind]?.label || sp.speech_kind,
      status: sp.status,
      topic: sp.topic ?? null,
      speechSummary: sp.speech_summary ?? null,
      highlights: sp.highlights ?? null,
      allocatedSeconds: sp.allocated_seconds,
      startedAt: sp.started_at ?? null,
      endedAt: sp.ended_at ?? null,
    })),
    discussionNotes: ((notesRes.data ?? []) as PlenaryDiscussionNote[]).map((n) => ({
      noteType: n.note_type,
      speakerName: n.speaker_name ?? null,
      title: n.title ?? null,
      content: n.content,
      isApprovedResolution: Boolean(n.is_approved_resolution),
      createdAt: n.created_at,
    })),
    bookEntries: ((booksRes.data ?? []) as ChamberBookEntry[]).map((b) => ({
      id: b.id,
      bookCode: b.book_code,
      entryNumber: b.entry_number,
      entryYear: b.entry_year,
      title: b.title,
      status: b.status,
      recordedOn: b.recorded_on,
    })),
    auditTimeline: ((histRes.data ?? []) as LegislativeHistoryEvent[]).map((h) => ({
      action: h.action,
      entityType: h.entity_type,
      entityLabel: h.entity_label ?? null,
      summary: h.summary,
      actorName: h.actor_name ?? null,
      actorRole: h.actor_role ?? null,
      createdAt: h.created_at,
    })),
  };

  const reportHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(corePayload))
    .digest("hex");

  return {
    ...corePayload,
    reportHash,
  };
}

export async function generateAndPersistSessionReport(
  admin: SupabaseClient,
  sessionId: string,
  actorUserId?: string | null
): Promise<SessionOfficialReportPayload | null> {
  const report = await buildSessionOfficialReport(admin, sessionId);
  if (!report) return null;

  await admin
    .from("plenary_sessions")
    .update({
      final_report_json: report as unknown as Record<string, unknown>,
      ...(actorUserId ? { updated_by: actorUserId } : {}),
    })
    .eq("id", sessionId);

  return report;
}

export function formatSessionReportAsText(report: SessionOfficialReportPayload): string {
  const lines: string[] = [];
  lines.push(`SESSAO: ${report.session.title} (${report.session.sessionTypeLabel} n. ${report.session.sessionNumber}/${report.session.sessionYear})`);
  lines.push(`STATUS: ${report.session.status.toUpperCase()} | FASE: ${report.session.currentPhase}`);
  lines.push(`AGENDADA PARA: ${new Date(report.session.scheduledFor).toLocaleString("pt-BR")}`);
  if (report.session.openedAt) {
    lines.push(`ABERTA EM: ${new Date(report.session.openedAt).toLocaleString("pt-BR")}`);
  }
  if (report.session.closedAt) {
    lines.push(`ENCERRADA EM: ${new Date(report.session.closedAt).toLocaleString("pt-BR")}`);
  }
  if (report.session.presidingCouncilorName) {
    lines.push(`PRESIDENCIA DOS TRABALHOS: ${report.session.presidingCouncilorName}`);
  }
  lines.push("");
  lines.push("1. QUORUM E CHAMADA DE PRESENCA");
  lines.push(
    `Presentes: ${report.quorumSummary.presentCount} / ${report.quorumSummary.totalSeats} cadeiras ` +
      `(1/3 = ${report.quorumSummary.oneThird} | Maioria Absoluta = ${report.quorumSummary.absoluteMajority} | 2/3 = ${report.quorumSummary.twoThirds})`
  );
  lines.push(
    `Ausentes: ${report.quorumSummary.absentCount} | Licenciados: ${report.quorumSummary.licensedCount} | Impedidos: ${report.quorumSummary.impededCount}`
  );
  lines.push(
    `Validacao Presencial: PIN Ao Vivo (${report.quorumSummary.pinVerifiedCount}) | Portal Remoto (${report.quorumSummary.portalVerifiedCount}) | Mesa (${report.quorumSummary.mesaVerifiedCount})`
  );
  for (const att of report.attendance) {
    lines.push(
      ` - ${att.seatNumber ? `#${att.seatNumber} ` : ""}${att.councilorName} (${att.party || "S/P"}): ${att.status.toUpperCase()}` +
        (att.checkedInVia ? ` via ${att.checkedInVia}` : "") +
        (att.arrivalPhase ? ` [${att.arrivalPhase}]` : "")
    );
  }

  lines.push("");
  lines.push("2. SINTESE EXECUTIVA E DECISOES APROVADAS");
  lines.push(`Sintese Geral: ${report.executiveMemory.sessionSummary || "Sem sintese geral registrada."}`);
  lines.push(
    `Decisoes Aprovadas: ${report.executiveMemory.approvedDecisionsSummary || "Nenhuma consolidacao manual registrada."}`
  );

  lines.push("");
  lines.push(`3. ORDEM DO DIA E DELIBERACOES (${report.agendaItems.length} itens)`);
  if (report.agendaItems.length === 0) {
    lines.push("Nenhum item deliberado na pauta.");
  } else {
    for (const item of report.agendaItems) {
      const kindLabel = PLENARY_AGENDA_KIND_LABELS[item.itemKind as keyof typeof PLENARY_AGENDA_KIND_LABELS] || item.itemKind;
      const statusLabel = VOTING_STATUS_LABELS[item.votingStatus] || item.votingStatus;
      lines.push(`[#${item.orderIndex}] ${item.codeLabel} - ${item.title} (${kindLabel})`);
      lines.push(
        `  Resultado: ${statusLabel} | Modo: ${item.votingMode} | Quórum: ${item.quorumRule} | Placar: SIM ${item.votesYes} / NAO ${item.votesNo} / ABST ${item.votesAbstain} / IMP ${item.votesImpeded}`
      );
      if (item.resultNotes) lines.push(`  Ata/Resultado: ${item.resultNotes}`);
      if (item.discussionSummary) lines.push(`  Discussao: ${item.discussionSummary}`);
      if (item.approvedAmendmentsSummary) lines.push(`  Emendas Aprovadas: ${item.approvedAmendmentsSummary}`);
      if (item.deliberationOutcomeText) lines.push(`  Despacho Final: ${item.deliberationOutcomeText}`);
      if (item.votingMode === "secreta") {
        lines.push(`  Escrutinio Secreto (RI Art. 231): ${item.secretReceiptsCount ?? 0} recibos computados com sigilo preservado.`);
      } else if (item.nominalVotes && item.nominalVotes.length > 0) {
        lines.push(
          `  Votos Nominais: ${item.nominalVotes
            .map((v) => `${v.councilorName}: ${CHOICE_LABELS[v.choice] || v.choice}${v.isTiebreak ? " (Minerval)" : ""}`)
            .join("; ")}`
        );
      }
      lines.push("");
    }
  }

  lines.push(`4. TRIBUNA E ORADORES (${report.speakers.length})`);
  if (report.speakers.length === 0) {
    lines.push("Nenhum pronunciamento registrado em tribuna.");
  } else {
    for (const sp of report.speakers) {
      lines.push(` - ${sp.speakerName} [${sp.speechKindLabel} | ${sp.status}]${sp.topic ? ` — Tema: ${sp.topic}` : ""}`);
      if (sp.speechSummary) lines.push(`   Resumo: ${sp.speechSummary}`);
    }
  }

  lines.push("");
  lines.push(`5. NOTAS DE DEBATES E QUESTOES DE ORDEM (${report.discussionNotes.length})`);
  if (report.discussionNotes.length === 0) {
    lines.push("Nenhuma nota analitica registrada.");
  } else {
    for (const dn of report.discussionNotes) {
      lines.push(
        ` - [${dn.noteType}]${dn.speakerName ? ` ${dn.speakerName}` : ""}: ${dn.title ? `${dn.title} — ` : ""}${dn.content}${dn.isApprovedResolution ? " (DELIBERACAO APROVADA)" : ""}`
      );
    }
  }

  if (report.bookEntries.length > 0) {
    lines.push("");
    lines.push("6. ASSENTAMENTOS EM LIVROS OFICIAIS");
    for (const bk of report.bookEntries) {
      lines.push(` - Assento ${bk.entryNumber}/${bk.entryYear} [${bk.bookCode}] — ${bk.title} (${bk.status})`);
    }
  }

  return lines.join("\n");
}

export function buildSessionReportPdf(report: SessionOfficialReportPayload): {
  buffer: Buffer;
  sha256: string;
} {
  return buildOfficialPdfBuffer({
    institutionName: report.chamber.name,
    documentTitle: `RELATORIO OFICIAL DA SESSAO — ${report.session.sessionTypeLabel.toUpperCase()} N. ${report.session.sessionNumber}/${report.session.sessionYear}`,
    subtitle: `${report.session.title}${report.chamber.legislatureName ? ` · ${report.chamber.legislatureName}` : ""}`,
    bodyText: formatSessionReportAsText(report),
    documentHash: report.reportHash,
    timestampIso: report.generatedAt,
  });
}

export function formatSessionReportAsHtml(report: SessionOfficialReportPayload): string {
  const presentList = report.attendance
    .filter((a) => a.status === "presente")
    .map((a) => `${a.councilorName}${a.party ? ` (${a.party})` : ""}`)
    .join(", ");

  const agendaHtml = report.agendaItems
    .map(
      (it) => `<div class="box">
        <div class="box-title">#${it.orderIndex} · ${escapeHtml(it.codeLabel)} — ${escapeHtml(it.title)}</div>
        <div class="meta">Resultado: <strong>${escapeHtml(VOTING_STATUS_LABELS[it.votingStatus] || it.votingStatus)}</strong> · Modo: ${escapeHtml(it.votingMode)} · SIM ${it.votesYes} / NÃO ${it.votesNo} / ABST ${it.votesAbstain} / IMP ${it.votesImpeded}</div>
        ${it.discussionSummary ? `<p><strong>Discussões:</strong> ${escapeHtml(it.discussionSummary)}</p>` : ""}
        ${it.approvedAmendmentsSummary ? `<p><strong>Emendas aprovadas:</strong> ${escapeHtml(it.approvedAmendmentsSummary)}</p>` : ""}
        ${it.deliberationOutcomeText ? `<p><strong>Deliberação Final:</strong> ${escapeHtml(it.deliberationOutcomeText)}</p>` : ""}
        ${
          it.votingMode === "secreta"
            ? `<p class="meta">Escrutínio secreto: ${it.secretReceiptsCount ?? 0} recibo(s) com sigilo absoluto (RI Art. 231).</p>`
            : it.nominalVotes && it.nominalVotes.length > 0
              ? `<p class="meta"><strong>Chamada Nominal:</strong> ${escapeHtml(
                  it.nominalVotes
                    .map((v) => `${v.councilorName}: ${CHOICE_LABELS[v.choice] || v.choice}`)
                    .join(" · ")
                )}</p>`
              : ""
        }
      </div>`
    )
    .join("");

  const notesHtml = report.discussionNotes
    .map(
      (dn) => `<li><strong>[${escapeHtml(dn.noteType)}]${dn.speakerName ? ` ${escapeHtml(dn.speakerName)}` : ""}:</strong> ${
        dn.title ? `<em>${escapeHtml(dn.title)}</em> — ` : ""
      }${escapeHtml(dn.content)}${dn.isApprovedResolution ? " <strong>(DELIBERAÇÃO APROVADA)</strong>" : ""}</li>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Relatório Oficial — ${escapeHtml(report.session.title)}</title>
  <style>
    body { font-family: Georgia, serif; margin: 36px; color: #111827; line-height: 1.5; }
    header { text-align: center; border-bottom: 2px solid #176B52; padding-bottom: 14px; margin-bottom: 22px; }
    h1 { font-size: 18px; text-transform: uppercase; margin: 0 0 4px; }
    h2 { font-size: 14px; color: #374151; margin: 0; }
    h3 { margin-top: 20px; font-size: 14px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; color: #176B52; }
    .meta { font-size: 12px; color: #4b5563; }
    .box { border: 1px solid #d1d5db; padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
    .box-title { font-weight: bold; font-size: 13px; margin-bottom: 4px; }
    footer { margin-top: 28px; padding-top: 12px; border-top: 1px solid #cbd5e1; font-size: 11px; color: #4b5563; }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(report.chamber.name)}</h1>
    <h2>Relatório Oficial Consolidado — ${escapeHtml(report.session.title)}</h2>
    <div class="meta">${escapeHtml(report.session.sessionTypeLabel)} nº ${report.session.sessionNumber}/${report.session.sessionYear} · Status: ${escapeHtml(report.session.status)}</div>
  </header>
  <h3>1. Quórum e Lista de Presença (${report.quorumSummary.presentCount}/${report.quorumSummary.totalSeats} presentes)</h3>
  <p style="font-size:12px;"><strong>Presentes:</strong> ${escapeHtml(presentList || "Nenhum registrado")}</p>
  <p class="meta">Validações: PIN Ao Vivo (${report.quorumSummary.pinVerifiedCount}) · Portal 1-Clique (${report.quorumSummary.portalVerifiedCount}) · Mesa (${report.quorumSummary.mesaVerifiedCount})</p>
  <h3>2. Síntese Executiva &amp; Decisões Aprovadas</h3>
  <p style="font-size:12px;"><strong>Síntese Geral:</strong> ${escapeHtml(report.executiveMemory.sessionSummary || "Sem síntese geral registrada.")}</p>
  <p style="font-size:12px;"><strong>Decisões Aprovadas:</strong> ${escapeHtml(report.executiveMemory.approvedDecisionsSummary || "Nenhuma consolidação registrada.")}</p>
  <h3>3. Ordem do Dia &amp; Votações (${report.agendaItems.length})</h3>
  ${agendaHtml || "<p class='meta'>Sem matérias pautadas.</p>"}
  <h3>4. Atas de Debates &amp; Encaminhamentos (${report.discussionNotes.length})</h3>
  <ul>${notesHtml || "<li class='meta'>Nenhuma nota registrada.</li>"}</ul>
  <footer>
    Hash SHA-256 de Integridade: <code>${escapeHtml(report.reportHash)}</code> · Gerado em ${new Date(report.generatedAt).toLocaleString("pt-BR")} · Gabinete Digital 360°
  </footer>
</body>
</html>`;
}
