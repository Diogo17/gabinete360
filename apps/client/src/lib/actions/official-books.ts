"use server";

import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { createClient } from "../supabase/server";
import { requireModuleEnabled } from "../tenant/entitlements";
import { callGeminiText, extractJsonObject } from "../ai/gemini-client";
import { buildOfficialPdfBuffer } from "../signature/pdf-artifact";
import { PLENARY_SESSION_TYPE_LABELS } from "../legislative/plenary-rules";
import { registerNormNodeAmendmentAction } from "./living-norms";
import { OFFICIAL_BOOK_CATALOG } from "../legislative/official-books-catalog";
import { normConsolidationSchema, officialBookEntrySchema } from "../validation/schemas";
import { recordLegislativeHistory } from "../legislative/history";
import type {
  ChamberBookCode,
  ChamberBookEntry,
  ChamberGovernanceContext,
  ChamberOfficialBook,
  NormConsolidationProposal,
  NormNode,
  PlenaryAgendaItem,
  PlenaryAttendance,
  PlenaryDiscussionNote,
  PlenarySession,
  PlenarySpeaker,
  PlenaryVote,
} from "@gabinete360/types";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

/**
 * Calcula prazo aproximado de N dias úteis a partir de uma data base (LOM Art. 52 — 15 dias úteis).
 */
function addBusinessDaysIso(startDateIso: string, businessDays: number): string {
  const d = new Date(`${startDateIso}T12:00:00Z`);
  let added = 0;
  while (added < businessDays) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) added += 1;
  }
  return d.toISOString().slice(0, 10);
}

async function requireChamberForBooks(organizationId: string, requireWrite = false) {
  if (!UUID_REGEX.test(organizationId)) {
    throw new Error("Organização inválida.");
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Usuário não autenticado.");

  const { data: ctxData, error: ctxErr } = await supabase.rpc("get_chamber_governance_context", {
    p_org_id: organizationId,
  });
  const ctx = ctxData as ChamberGovernanceContext | null;
  if (ctxErr || !ctx?.authorized || !ctx.has_chamber || !ctx.chamber?.id) {
    throw new Error(ctxErr?.message || "Nenhuma Câmara Municipal vinculada a este workspace.");
  }

  const chamberId = ctx.chamber.id;
  const modCheck = await requireModuleEnabled(chamberId, "legislative");
  if (!modCheck.ok) {
    throw new Error(modCheck.error);
  }
  const { data: canControl } = await supabase.rpc("can_control_chamber_plenary", {
    p_chamber_org_id: chamberId,
    p_user_id: user.id,
  });
  const canWriteBooks = Boolean(canControl);
  if (requireWrite && !canWriteBooks) {
    throw new Error("Apenas a Presidência ou Secretaria Legislativa pode escriturar Livros Oficiais.");
  }

  const admin = getAdminSupabase();
  if (!admin) throw new Error("Service role indisponível.");

  return { user, ctx, chamberId, chamberName: ctx.chamber.name, admin, canWriteBooks };
}

async function ensureNineBooksSeeded(admin: NonNullable<ReturnType<typeof getAdminSupabase>>, chamberId: string) {
  const { data: existing } = await admin
    .from("chamber_official_books")
    .select("*")
    .eq("chamber_organization_id", chamberId);

  const existingCodes = new Set((existing ?? []).map((b) => b.book_code as string));
  const missing = OFFICIAL_BOOK_CATALOG.filter((c) => !existingCodes.has(c.book_code));

  if (missing.length > 0) {
    await admin.from("chamber_official_books").upsert(
      missing.map((m) => ({
        chamber_organization_id: chamberId,
        book_code: m.book_code,
        book_number: m.book_number,
        title: m.title,
        legal_basis: m.legal_basis,
        description: m.description,
      })),
      { onConflict: "chamber_organization_id,book_code,book_number" }
    );
  }

  const { data: allBooks } = await admin
    .from("chamber_official_books")
    .select("*")
    .eq("chamber_organization_id", chamberId)
    .order("book_number", { ascending: true });

  return (allBooks ?? []) as ChamberOfficialBook[];
}

async function archivePdfToDossiers(params: {
  admin: NonNullable<ReturnType<typeof getAdminSupabase>>;
  chamberId: string;
  chamberName: string;
  folder: string;
  filename: string;
  documentTitle: string;
  subtitle?: string;
  bodyText: string;
}) {
  const { buffer, sha256 } = buildOfficialPdfBuffer({
    institutionName: params.chamberName,
    documentTitle: params.documentTitle,
    subtitle: params.subtitle,
    bodyText: params.bodyText,
    documentHash: undefined,
    timestampIso: new Date().toISOString(),
  });
  const year = new Date().getFullYear();
  const storagePath = `${params.chamberId}/${params.folder}/${year}/${params.filename}.pdf`;

  const { error } = await params.admin.storage
    .from("plenary-dossiers")
    .upload(storagePath, buffer, {
      contentType: "application/pdf",
      upsert: true,
    });

  if (error) {
    return { bucket: null, path: null, sha256 };
  }
  return { bucket: "plenary-dossiers", path: storagePath, sha256 };
}

export async function getOfficialBooksOverviewAction(
  organizationId: string,
  options?: { page?: number; pageSize?: number }
): Promise<{
  success: boolean;
  error?: string;
  chamberName?: string;
  canWriteBooks?: boolean;
  books?: ChamberOfficialBook[];
  entries?: ChamberBookEntry[];
  entriesTotal?: number;
  sessions?: PlenarySession[];
  approvedAgendaItems?: Array<PlenaryAgendaItem & { session_title?: string }>;
  proposals?: NormConsolidationProposal[];
  normDocuments?: Array<{ id: string; norm_code: string; title: string }>;
}> {
  try {
    const page = Math.max(1, options?.page ?? 1);
    const pageSize = Math.min(Math.max(1, options?.pageSize ?? 120), 200);
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const { chamberId, chamberName, admin, canWriteBooks } = await requireChamberForBooks(organizationId, false);
    const books = await ensureNineBooksSeeded(admin, chamberId);

    const [entriesRes, sessionsRes, approvedItemsRes, proposalsRes, normDocsRes] = await Promise.all([
      admin
        .from("chamber_book_entries")
        .select("*", { count: "exact" })
        .eq("chamber_organization_id", chamberId)
        .is("deleted_at", null)
        .order("entry_year", { ascending: false })
        .order("entry_number", { ascending: false })
        .range(from, to),
      admin
        .from("plenary_sessions")
        .select("*")
        .eq("chamber_organization_id", chamberId)
        .is("deleted_at", null)
        .order("scheduled_for", { ascending: false })
        .range(0, 29),
      admin
        .from("plenary_agenda_items")
        .select("*")
        .eq("chamber_organization_id", chamberId)
        .eq("voting_status", "approved")
        .is("deleted_at", null)
        .order("closed_at", { ascending: false, nullsFirst: false })
        .range(0, 39),
      admin
        .from("norm_consolidation_proposals")
        .select("*")
        .eq("chamber_organization_id", chamberId)
        .order("created_at", { ascending: false })
        .range(0, 39),
      admin
        .from("norm_documents")
        .select("id, norm_code, title")
        .eq("organization_id", chamberId)
        .eq("is_active", true)
        .order("norm_code", { ascending: true }),
    ]);

    const sessionsList = (sessionsRes.data ?? []) as PlenarySession[];
    const sessTitleMap = new Map(sessionsList.map((s) => [s.id, s.title]));

    return {
      success: true,
      chamberName,
      canWriteBooks,
      books,
      entries: (entriesRes.data ?? []) as ChamberBookEntry[],
      entriesTotal: entriesRes.count ?? (entriesRes.data?.length ?? 0),
      sessions: sessionsList,
      approvedAgendaItems: ((approvedItemsRes.data ?? []) as PlenaryAgendaItem[]).map((it) => ({
        ...it,
        session_title: sessTitleMap.get(it.session_id),
      })),
      proposals: (proposalsRes.data ?? []) as NormConsolidationProposal[],
      normDocuments: (normDocsRes.data ?? []) as Array<{ id: string; norm_code: string; title: string }>,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Erro ao carregar Livros Oficiais da Câmara.",
    };
  }
}

export async function generateSessionMinutesToBookAction(
  organizationId: string,
  sessionId: string
) {
  try {
    const { user, chamberId, chamberName, admin } = await requireChamberForBooks(organizationId, true);
    if (!UUID_REGEX.test(sessionId)) return { success: false, error: "Sessão inválida." };

    const books = await ensureNineBooksSeeded(admin, chamberId);
    const book1 = books.find((b) => b.book_code === "book_1_atas_plenario");
    if (!book1) return { success: false, error: "Livro 1 (Atas do Plenário) indisponível." };

    const [sessRes, councilorsRes, attRes, agendaRes, votesRes, speakersRes, notesRes] = await Promise.all([
      admin
        .from("plenary_sessions")
        .select("*")
        .eq("id", sessionId)
        .eq("chamber_organization_id", chamberId)
        .is("deleted_at", null)
        .maybeSingle(),
      admin.from("chamber_councilors").select("*").eq("chamber_organization_id", chamberId),
      admin.from("plenary_attendance").select("*").eq("session_id", sessionId),
      admin
        .from("plenary_agenda_items")
        .select("*")
        .eq("session_id", sessionId)
        .is("deleted_at", null)
        .order("order_index", { ascending: true }),
      admin.from("plenary_votes").select("*").eq("session_id", sessionId),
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
    ]);

    const session = sessRes.data as PlenarySession | null;
    if (!session) return { success: false, error: "Sessão plenária não encontrada nesta Câmara." };

    const councilorMap = new Map((councilorsRes.data ?? []).map((c) => [c.id as string, c]));
    const attendance = (attRes.data ?? []) as PlenaryAttendance[];
    const presentNames = attendance
      .filter((a) => a.status === "presente")
      .map((a) => councilorMap.get(a.councilor_id)?.parliamentary_name || "Vereador")
      .sort();
    const absentNames = attendance
      .filter((a) => a.status !== "presente")
      .map((a) => `${councilorMap.get(a.councilor_id)?.parliamentary_name || "Vereador"} (${a.status})`)
      .sort();

    const agenda = (agendaRes.data ?? []) as PlenaryAgendaItem[];
    const votes = (votesRes.data ?? []) as PlenaryVote[];
    const speakers = (speakersRes.data ?? []) as PlenarySpeaker[];
    const discussionNotes = (notesRes.data ?? []) as PlenaryDiscussionNote[];

    const dateFormatted = new Date(session.scheduled_for).toLocaleString("pt-BR");
    const agendaBlock =
      agenda.length === 0
        ? "Nenhuma matéria submetida à votação na Ordem do Dia."
        : agenda
            .map((item) => {
              const extras = [
                item.discussion_summary ? `Discussões: ${item.discussion_summary}` : "",
                item.approved_amendments_summary ? `Emendas aprovadas: ${item.approved_amendments_summary}` : "",
                item.deliberation_outcome_text ? `Deliberação final: ${item.deliberation_outcome_text}` : "",
              ]
                .filter(Boolean)
                .join(" | ");
              if (item.voting_mode === "secreta") {
                return `- ${item.code_label} (${item.title}): Votação em Escrutínio Secreto (RI Art. 231). Resultado apurado: ${item.voting_status.toUpperCase()}. ${item.result_notes || ""}${extras ? ` [${extras}]` : ""}`;
              }
              const itemVotes = votes.filter((v) => v.agenda_item_id === item.id);
              const nominalList = itemVotes
                .map(
                  (v) =>
                    `${v.councilor_name_snapshot || councilorMap.get(v.councilor_id)?.parliamentary_name || "Vereador"}: ${v.choice.toUpperCase()}`
                )
                .join("; ");
              return `- ${item.code_label} (${item.title}) | Status: ${item.voting_status.toUpperCase()} | Placar: SIM ${item.votes_yes} / NÃO ${item.votes_no} / ABST ${item.votes_abstain}. ${nominalList ? `Chamada Nominal: ${nominalList}.` : ""} ${item.result_notes || ""}${extras ? ` | ${extras}` : ""}`;
            })
            .join("\n");

    const speakersBlock =
      speakers.length === 0
        ? "Sem registros de pronunciamentos na Tribuna."
        : speakers
            .map((sp) => {
              const base = `- ${sp.speaker_name} (${sp.speech_kind}): ${sp.topic || "Tema livre"}`;
              const details = [
                sp.speech_summary ? `Síntese: ${sp.speech_summary}` : "",
                sp.highlights ? `Destaques: ${sp.highlights}` : "",
              ]
                .filter(Boolean)
                .join(" · ");
              return details ? `${base} — ${details}` : base;
            })
            .join("\n");

    const discussionsLines: string[] = [];
    if (session.session_summary) {
      discussionsLines.push(`Síntese Geral da Sessão: ${session.session_summary}`);
    }
    if (session.approved_decisions_summary) {
      discussionsLines.push(`Decisões e Encaminhamentos Aprovados: ${session.approved_decisions_summary}`);
    }
    for (const dn of discussionNotes) {
      const flag = dn.is_approved_resolution ? " [DELIBERAÇÃO APROVADA]" : "";
      const author = dn.speaker_name ? ` (${dn.speaker_name})` : "";
      discussionsLines.push(`- [${dn.note_type.toUpperCase()}${flag}]${author}${dn.title ? ` ${dn.title}:` : ""} ${dn.content}`);
    }
    const discussionsBlock =
      discussionsLines.length > 0
        ? discussionsLines.join("\n")
        : "Sem registros complementares de encaminhamentos ou questões de ordem.";

    const fullContent = [
      `ATA DA ${PLENARY_SESSION_TYPE_LABELS[session.session_type].toUpperCase()} Nº ${session.session_number}/${session.session_year}`,
      `${chamberName} · Realizada em ${dateFormatted}`,
      "",
      "1. VERIFICAÇÃO DE QUÓRUM E PRESENÇA (RI Art. 32 e Art. 41):",
      `Presentes (${presentNames.length}): ${presentNames.join(", ") || "Nenhum registrado"}.`,
      `Ausentes/Impedidos (${absentNames.length}): ${absentNames.join(", ") || "Nenhum"}.`,
      "",
      "2. ORDEM DO DIA, DISCUSSÕES E DELIBERAÇÕES:",
      agendaBlock,
      "",
      "3. USO DA TRIBUNA E GRANDE EXPEDIENTE:",
      speakersBlock,
      "",
      "4. HISTÓRICO DE DEBATES, QUESTÕES DE ORDEM E DELIBERAÇÕES CONSOLIDADAS:",
      discussionsBlock,
      "",
      "5. ENCERRAMENTO E DISPONIBILIZAÇÃO REGIMENTAL:",
      `Ata lavrada eletronicamente nos termos do RI Art. 41 § 3º (disponibilizada para leitura prévia com 48h de antecedência).`,
    ].join("\n");

    const entryYear = session.session_year;
    const { data: maxRow } = await admin
      .from("chamber_book_entries")
      .select("entry_number")
      .eq("chamber_organization_id", chamberId)
      .eq("book_code", "book_1_atas_plenario")
      .eq("entry_year", entryYear)
      .order("entry_number", { ascending: false })
      .limit(1);

    const nextNumber = (maxRow?.[0]?.entry_number ?? 0) + 1;
    const archived = await archivePdfToDossiers({
      admin,
      chamberId,
      chamberName,
      folder: "atas",
      filename: `ata-${session.session_type}-${session.session_number}-${entryYear}-${Date.now()}`,
      documentTitle: `Ata — ${session.title}`,
      subtitle: `Livro 1 · Assento nº ${nextNumber}/${entryYear} (RI Art. 41)`,
      bodyText: fullContent,
    });

    const { data: inserted, error } = await admin
      .from("chamber_book_entries")
      .insert({
        chamber_organization_id: chamberId,
        book_id: book1.id,
        book_code: "book_1_atas_plenario",
        entry_year: entryYear,
        entry_number: nextNumber,
        title: `Ata — ${session.title}`,
        summary: `Presença: ${presentNames.length} vereadores · Matérias deliberadas: ${agenda.length} · Notas: ${discussionNotes.length}.`,
        full_content: fullContent,
        legal_basis: "RI Art. 41 e Art. 260 § 1º, I",
        session_id: session.id,
        artifact_bucket: archived.bucket,
        artifact_path: archived.path,
        artifact_hash: archived.sha256,
        status: "draft",
        recorded_on: new Date().toISOString().slice(0, 10),
        recorded_by: user.id,
        updated_by: user.id,
      })
      .select("*")
      .single();

    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId: chamberId,
      sessionId: session.id,
      entityType: "book_entry",
      entityId: String(inserted.id),
      entityLabel: inserted.title,
      action: "book_recorded",
      summary: `Ata lavrada no Livro 1 (Assento ${nextNumber}/${entryYear}) com consolidação de discussões e votações.`,
      afterSnapshot: { book_code: "book_1_atas_plenario", entry_number: nextNumber, entry_year: entryYear },
      actorUserId: user.id,
    });

    revalidatePath("/legislativo/livros");
    revalidatePath("/legislativo/historico");
    return { success: true, entry: inserted as ChamberBookEntry };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao lavrar ata." };
  }
}

export async function generateAutographFromAgendaItemAction(
  organizationId: string,
  agendaItemId: string,
  sendDateIso?: string
) {
  try {
    const { user, chamberId, chamberName, admin } = await requireChamberForBooks(organizationId, true);
    if (!UUID_REGEX.test(agendaItemId)) return { success: false, error: "Matéria inválida." };

    const books = await ensureNineBooksSeeded(admin, chamberId);
    const book4 = books.find((b) => b.book_code === "book_4_autografos_sancao");
    if (!book4) return { success: false, error: "Livro 4 (Autógrafos) indisponível." };

    const { data: item } = await admin
      .from("plenary_agenda_items")
      .select("*")
      .eq("id", agendaItemId)
      .eq("chamber_organization_id", chamberId)
      .maybeSingle();

    if (!item) return { success: false, error: "Matéria não encontrada." };
    const agenda = item as PlenaryAgendaItem;

    // Incorpora automaticamente emendas vinculadas que também tenham sido aprovadas!
    const { data: childAmendments } = await admin
      .from("plenary_agenda_items")
      .select("*")
      .eq("parent_agenda_item_id", agenda.id)
      .eq("voting_status", "approved")
      .order("order_index", { ascending: true });

    const amendments = (childAmendments ?? []) as PlenaryAgendaItem[];
    const dispatchDate = sendDateIso || new Date().toISOString().slice(0, 10);
    const executiveDeadline = addBusinessDaysIso(dispatchDate, 15);
    const entryYear = new Date().getFullYear();

    const { data: maxRow } = await admin
      .from("chamber_book_entries")
      .select("entry_number")
      .eq("chamber_organization_id", chamberId)
      .eq("book_code", "book_4_autografos_sancao")
      .eq("entry_year", entryYear)
      .order("entry_number", { ascending: false })
      .limit(1);

    const nextNumber = (maxRow?.[0]?.entry_number ?? 0) + 1;

    const consolidatedBody = [
      `AUTÓGRAFO DE LEI Nº ${String(nextNumber).padStart(3, "0")}/${entryYear}`,
      `Referência: ${agenda.code_label} — ${agenda.title}`,
      `Aprovado em Plenário (Placar: SIM ${agenda.votes_yes} / NÃO ${agenda.votes_no} / ABST ${agenda.votes_abstain})`,
      `Prazo Constitucional do Executivo p/ Sanção ou Veto (LOM Art. 52 — 15 dias úteis): até ${executiveDeadline}`,
      "",
      "REDAÇÃO FINAL CONSOLIDADA:",
      agenda.proposed_text || agenda.original_text || agenda.summary,
      ...(amendments.length > 0
        ? [
            "",
            "EMENDAS APROVADAS E INCORPORADAS NA REDAÇÃO FINAL:",
            ...amendments.map(
              (em) => `- ${em.code_label} (${em.title}): ${em.proposed_text || em.summary}`
            ),
          ]
        : []),
      "",
      `Câmara Municipal de ${chamberName}, em ${dispatchDate}. Remeta-se ao Poder Executivo para os fins do Art. 52 da Lei Orgânica Municipal.`,
    ].join("\n");

    const archived = await archivePdfToDossiers({
      admin,
      chamberId,
      chamberName,
      folder: "autografos",
      filename: `autografo-${nextNumber}-${entryYear}-${Date.now()}`,
      documentTitle: `Autógrafo nº ${nextNumber}/${entryYear} (${agenda.code_label})`,
      subtitle: `RI Art. 237 · Prazo Executivo LOM Art. 52: ${executiveDeadline}`,
      bodyText: consolidatedBody,
    });

    const { data: inserted, error } = await admin
      .from("chamber_book_entries")
      .insert({
        chamber_organization_id: chamberId,
        book_id: book4.id,
        book_code: "book_4_autografos_sancao",
        entry_year: entryYear,
        entry_number: nextNumber,
        title: `Autógrafo nº ${String(nextNumber).padStart(3, "0")}/${entryYear} — ${agenda.code_label}`,
        summary: `${agenda.title} · Prazo Sanção/Veto (15d úteis): ${executiveDeadline}`,
        full_content: consolidatedBody,
        legal_basis: "RI Art. 237 e LOM Art. 52",
        session_id: agenda.session_id,
        agenda_item_id: agenda.id,
        legislative_item_id: agenda.legislative_item_id || null,
        artifact_bucket: archived.bucket,
        artifact_path: archived.path,
        artifact_hash: archived.sha256,
        executive_deadline: executiveDeadline,
        status: "signed",
        recorded_on: dispatchDate,
        recorded_by: user.id,
        signed_at: new Date().toISOString(),
        signed_by: user.id,
        updated_by: user.id,
      })
      .select("*")
      .single();

    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId: chamberId,
      sessionId: agenda.session_id,
      entityType: "book_entry",
      entityId: String(inserted.id),
      entityLabel: inserted.title,
      action: "book_recorded",
      summary: `Autógrafo gerado no Livro 4 para ${agenda.code_label} com prazo Executivo até ${executiveDeadline}.`,
      afterSnapshot: { book_code: "book_4_autografos_sancao", executive_deadline: executiveDeadline },
      actorUserId: user.id,
    });

    revalidatePath("/legislativo/livros");
    revalidatePath("/legislativo/prazos");
    revalidatePath("/legislativo/historico");
    return { success: true, entry: inserted as ChamberBookEntry, executiveDeadline };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao gerar autógrafo." };
  }
}

export async function createManualBookEntryAction(
  organizationId: string,
  input: {
    bookCode: ChamberBookCode;
    title: string;
    summary: string;
    fullContent: string;
    legalBasis?: string;
    recordedOn?: string;
    status?: "draft" | "signed" | "promulgated" | "archived";
  }
) {
  try {
    const parsedEntry = officialBookEntrySchema.safeParse(input);
    if (!parsedEntry.success) {
      return { success: false, error: parsedEntry.error.issues[0]?.message || "Dados do registro inválidos." };
    }
    const clean = parsedEntry.data;

    const { user, chamberId, chamberName, admin } = await requireChamberForBooks(organizationId, true);
    const books = await ensureNineBooksSeeded(admin, chamberId);
    const book = books.find((b) => b.book_code === clean.bookCode);
    if (!book) return { success: false, error: "Livro oficial não encontrado." };

    const title = clean.title;
    const fullContent = clean.fullContent;

    const recDate = input.recordedOn || new Date().toISOString().slice(0, 10);
    const entryYear = Number(recDate.slice(0, 4)) || new Date().getFullYear();

    const { data: maxRow } = await admin
      .from("chamber_book_entries")
      .select("entry_number")
      .eq("chamber_organization_id", chamberId)
      .eq("book_code", input.bookCode)
      .eq("entry_year", entryYear)
      .order("entry_number", { ascending: false })
      .limit(1);

    const nextNumber = (maxRow?.[0]?.entry_number ?? 0) + 1;
    const archived = await archivePdfToDossiers({
      admin,
      chamberId,
      chamberName,
      folder: input.bookCode,
      filename: `${input.bookCode}-${nextNumber}-${entryYear}-${Date.now()}`,
      documentTitle: `${book.title} — Assento ${nextNumber}/${entryYear}`,
      subtitle: title,
      bodyText: fullContent,
    });

    const targetStatus = input.status || "signed";
    const nowIso = new Date().toISOString();
    const { data: inserted, error } = await admin
      .from("chamber_book_entries")
      .insert({
        chamber_organization_id: chamberId,
        book_id: book.id,
        book_code: input.bookCode,
        entry_year: entryYear,
        entry_number: nextNumber,
        title,
        summary: input.summary.trim() || title,
        full_content: fullContent,
        legal_basis: input.legalBasis?.trim() || book.legal_basis,
        artifact_bucket: archived.bucket,
        artifact_path: archived.path,
        artifact_hash: archived.sha256,
        status: targetStatus,
        recorded_on: recDate,
        recorded_by: user.id,
        signed_at: targetStatus === "signed" || targetStatus === "promulgated" ? nowIso : null,
        signed_by: targetStatus === "signed" || targetStatus === "promulgated" ? user.id : null,
        updated_by: user.id,
      })
      .select("*")
      .single();

    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId: chamberId,
      entityType: "book_entry",
      entityId: String(inserted.id),
      entityLabel: inserted.title,
      action: "book_recorded",
      summary: `Assento manual registrado em ${book.title} (${nextNumber}/${entryYear}) com status "${targetStatus}".`,
      afterSnapshot: { book_code: input.bookCode, entry_number: nextNumber, entry_year: entryYear, status: targetStatus },
      actorUserId: user.id,
    });

    revalidatePath("/legislativo/livros");
    revalidatePath("/legislativo/historico");
    return { success: true, entry: inserted as ChamberBookEntry };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao escriturar registro." };
  }
}

export async function editBookEntryDraftAction(
  organizationId: string,
  entryId: string,
  input: {
    title: string;
    summary: string;
    fullContent: string;
    legalBasis?: string;
    recordedOn?: string;
  }
) {
  try {
    if (!UUID_REGEX.test(entryId)) return { success: false, error: "Assento inválido." };
    const { user, chamberId, chamberName, admin } = await requireChamberForBooks(organizationId, true);

    const { data: current } = await admin
      .from("chamber_book_entries")
      .select("*")
      .eq("id", entryId)
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .maybeSingle();

    if (!current) return { success: false, error: "Assento oficial não encontrado." };
    if (current.status !== "draft") {
      return {
        success: false,
        error: "Assento já assinado/promulgado é imutável; utilize a opção 'Retificar Termo' para aditar novo assento.",
      };
    }

    const cleanTitle = input.title.trim();
    const cleanContent = input.fullContent.trim();
    if (cleanTitle.length < 3 || cleanContent.length < 10) {
      return { success: false, error: "Informe título e texto completo válidos para o assento." };
    }

    const archived = await archivePdfToDossiers({
      admin,
      chamberId,
      chamberName,
      folder: current.book_code as string,
      filename: `${current.book_code}-${current.entry_number}-${current.entry_year}-rev-${Date.now()}`,
      documentTitle: `${cleanTitle} — Assento ${current.entry_number}/${current.entry_year}`,
      subtitle: "Minuta revisada antes da assinatura definitiva",
      bodyText: cleanContent,
    });

    const { data: updated, error } = await admin
      .from("chamber_book_entries")
      .update({
        title: cleanTitle,
        summary: input.summary.trim() || cleanTitle,
        full_content: cleanContent,
        legal_basis: input.legalBasis?.trim() || current.legal_basis,
        recorded_on: input.recordedOn || current.recorded_on,
        artifact_bucket: archived.bucket,
        artifact_path: archived.path,
        artifact_hash: archived.sha256,
        updated_by: user.id,
      })
      .eq("id", entryId)
      .eq("chamber_organization_id", chamberId)
      .select("*")
      .single();

    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId: chamberId,
      sessionId: current.session_id,
      entityType: "book_entry",
      entityId: entryId,
      entityLabel: cleanTitle,
      action: "updated",
      summary: `Minuta de assento no livro "${current.book_code}" atualizada antes da assinatura.`,
      beforeSnapshot: { title: current.title, summary: current.summary },
      afterSnapshot: { title: cleanTitle, summary: updated.summary },
      actorUserId: user.id,
    });

    revalidatePath("/legislativo/livros");
    revalidatePath("/legislativo/historico");
    return { success: true, entry: updated as ChamberBookEntry };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao editar minuta do livro." };
  }
}

export async function transitionOrRectifyBookEntryAction(
  organizationId: string,
  entryId: string,
  input: {
    mode: "sign" | "promulgate" | "archive" | "rectify" | "soft_delete";
    reason?: string;
    amendedTitle?: string;
    amendedSummary?: string;
    amendedFullContent?: string;
    legalBasis?: string;
  }
) {
  try {
    if (!UUID_REGEX.test(entryId)) return { success: false, error: "Assento inválido." };
    const { user, chamberId, chamberName, admin } = await requireChamberForBooks(organizationId, true);

    const { data: current } = await admin
      .from("chamber_book_entries")
      .select("*")
      .eq("id", entryId)
      .eq("chamber_organization_id", chamberId)
      .is("deleted_at", null)
      .maybeSingle();

    if (!current) return { success: false, error: "Assento oficial não encontrado." };
    const nowIso = new Date().toISOString();

    if (input.mode === "soft_delete") {
      if (current.status === "signed" || current.status === "promulgated" || current.status === "rectified") {
        return {
          success: false,
          error: "Assento oficial assinado/promulgado não pode ser excluído; utilize 'Retificar Termo' ou 'Arquivar'.",
        };
      }
      const deleteReason = input.reason?.trim() || "Minuta removida para Lixeira do Livro Oficial.";
      const { error } = await admin
        .from("chamber_book_entries")
        .update({
          deleted_at: nowIso,
          deleted_by: user.id,
          delete_reason: deleteReason,
          updated_by: user.id,
        })
        .eq("id", entryId)
        .eq("chamber_organization_id", chamberId);
      if (error) return { success: false, error: error.message };

      await recordLegislativeHistory(admin, {
        chamberOrganizationId: chamberId,
        organizationId: chamberId,
        sessionId: current.session_id,
        entityType: "book_entry",
        entityId: entryId,
        entityLabel: current.title,
        action: "soft_deleted",
        summary: `Minuta "${current.title}" movida para Lixeira.`,
        reason: deleteReason,
        actorUserId: user.id,
      });

      revalidatePath("/legislativo/livros");
      revalidatePath("/legislativo/historico");
      return { success: true };
    }

    if (input.mode === "sign" || input.mode === "promulgate" || input.mode === "archive") {
      const targetStatus =
        input.mode === "sign" ? "signed" : input.mode === "promulgate" ? "promulgated" : "archived";
      const { data: updated, error } = await admin
        .from("chamber_book_entries")
        .update({
          status: targetStatus,
          ...(targetStatus === "signed" || targetStatus === "promulgated"
            ? { signed_at: current.signed_at || nowIso, signed_by: current.signed_by || user.id }
            : {}),
          updated_by: user.id,
        })
        .eq("id", entryId)
        .eq("chamber_organization_id", chamberId)
        .select("*")
        .single();
      if (error) return { success: false, error: error.message };

      await recordLegislativeHistory(admin, {
        chamberOrganizationId: chamberId,
        organizationId: chamberId,
        sessionId: current.session_id,
        entityType: "book_entry",
        entityId: entryId,
        entityLabel: current.title,
        action: targetStatus === "signed" ? "signed" : "status_changed",
        summary: `Assento "${current.title}" alterado para "${targetStatus}".`,
        reason: input.reason?.trim() || null,
        beforeSnapshot: { status: current.status },
        afterSnapshot: { status: targetStatus },
        actorUserId: user.id,
      });

      revalidatePath("/legislativo/livros");
      revalidatePath("/legislativo/prazos");
      revalidatePath("/legislativo/historico");
      return { success: true, entry: updated as ChamberBookEntry };
    }

    // Mode: rectify — marca original como 'rectified' e gera termo aditivo assinado preservando integridade
    const reason = input.reason?.trim();
    if (!reason || reason.length < 5) {
      return { success: false, error: "Informe a justificativa regimental da retificação (mínimo 5 caracteres)." };
    }
    const newTitle = input.amendedTitle?.trim() || `Retificação — ${current.title}`;
    const newContent = input.amendedFullContent?.trim() || current.full_content;
    const recYear = Number((current.recorded_on as string)?.slice(0, 4)) || new Date().getFullYear();

    const { data: maxRow } = await admin
      .from("chamber_book_entries")
      .select("entry_number")
      .eq("chamber_organization_id", chamberId)
      .eq("book_code", current.book_code)
      .eq("entry_year", recYear)
      .order("entry_number", { ascending: false })
      .limit(1);

    const nextNumber = (maxRow?.[0]?.entry_number ?? 0) + 1;
    const archived = await archivePdfToDossiers({
      admin,
      chamberId,
      chamberName,
      folder: current.book_code as string,
      filename: `${current.book_code}-retif-${nextNumber}-${recYear}-${Date.now()}`,
      documentTitle: `${newTitle} — Assento Retificador ${nextNumber}/${recYear}`,
      subtitle: `Retifica Assento nº ${current.entry_number}/${current.entry_year} · Motivo: ${reason}`,
      bodyText: `${newContent}\n\n---\nJUSTIFICATIVA DA RETIFICAÇÃO:\n${reason}`,
    });

    await admin
      .from("chamber_book_entries")
      .update({
        status: "rectified",
        rectification_reason: reason,
        updated_by: user.id,
      })
      .eq("id", entryId)
      .eq("chamber_organization_id", chamberId);

    const { data: newEntry, error: insErr } = await admin
      .from("chamber_book_entries")
      .insert({
        chamber_organization_id: chamberId,
        book_id: current.book_id,
        book_code: current.book_code,
        entry_year: recYear,
        entry_number: nextNumber,
        title: newTitle,
        summary: input.amendedSummary?.trim() || `Termo retificador ao assento ${current.entry_number}/${current.entry_year}: ${reason}`,
        full_content: newContent,
        legal_basis: input.legalBasis?.trim() || current.legal_basis,
        session_id: current.session_id,
        agenda_item_id: current.agenda_item_id,
        legislative_item_id: current.legislative_item_id,
        rectifies_entry_id: entryId,
        rectification_reason: reason,
        artifact_bucket: archived.bucket,
        artifact_path: archived.path,
        artifact_hash: archived.sha256,
        status: "signed",
        recorded_on: nowIso.slice(0, 10),
        recorded_by: user.id,
        signed_at: nowIso,
        signed_by: user.id,
        updated_by: user.id,
      })
      .select("*")
      .single();

    if (insErr) return { success: false, error: insErr.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: chamberId,
      organizationId: chamberId,
      sessionId: current.session_id,
      entityType: "book_entry",
      entityId: String(newEntry.id),
      entityLabel: newTitle,
      action: "book_rectified",
      summary: `Termo retificador ${nextNumber}/${recYear} lavrado para o assento ${current.entry_number}/${current.entry_year}.`,
      reason,
      beforeSnapshot: { original_entry_id: entryId, original_status: current.status },
      afterSnapshot: { rectified_entry_id: newEntry.id, entry_number: nextNumber },
      actorUserId: user.id,
    });

    revalidatePath("/legislativo/livros");
    revalidatePath("/legislativo/historico");
    return { success: true, entry: newEntry as ChamberBookEntry };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao processar termo do livro." };
  }
}

export async function getBookEntryPdfUrlAction(organizationId: string, entryId: string) {
  try {
    const { chamberId, admin } = await requireChamberForBooks(organizationId, false);
    const { data: entry } = await admin
      .from("chamber_book_entries")
      .select("artifact_bucket, artifact_path")
      .eq("id", entryId)
      .eq("chamber_organization_id", chamberId)
      .maybeSingle();

    if (!entry?.artifact_path || !entry.artifact_bucket) {
      return { success: false, error: "PDF não anexado a este assento." };
    }
    const { data, error } = await admin.storage
      .from(entry.artifact_bucket as string)
      .createSignedUrl(entry.artifact_path as string, 900);
    if (error || !data?.signedUrl) {
      return { success: false, error: error?.message || "Erro ao gerar URL assinada do PDF." };
    }
    return { success: true, signedUrl: data.signedUrl };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao baixar PDF." };
  }
}

export async function extractNormAmendmentsProposalAction(
  organizationId: string,
  input: {
    normCode: "LOM" | "RI";
    amendingNormTitle: string;
    effectiveDate: string;
    sourceText: string;
    sessionId?: string | null;
    legislativeItemId?: string | null;
  }
) {
  try {
    const parsedConsol = normConsolidationSchema.safeParse(input);
    if (!parsedConsol.success) {
      return { success: false, error: parsedConsol.error.issues[0]?.message || "Dados de consolidação inválidos." };
    }
    const cleanConsol = parsedConsol.data;

    const { user, chamberId, admin } = await requireChamberForBooks(organizationId, true);
    const { data: normDocs } = await admin
      .from("norm_documents")
      .select("id, norm_code, title")
      .eq("organization_id", chamberId)
      .eq("norm_code", cleanConsol.normCode)
      .eq("is_active", true)
      .order("norm_year", { ascending: false })
      .limit(1);

    const normDoc = normDocs?.[0];
    if (!normDoc) {
      return { success: false, error: `Norma ${cleanConsol.normCode} não localizada para esta Câmara.` };
    }

    const { data: nodes } = await admin
      .from("norm_nodes")
      .select("id, code_label, node_type, clean_text")
      .eq("norm_document_id", normDoc.id)
      .eq("node_type", "artigo");

    const articleNodes = (nodes ?? []) as Array<Pick<NormNode, "id" | "code_label" | "node_type" | "clean_text">>;
    const cleanSource = cleanConsol.sourceText;

    // Extração inteligente (Gemini + fallback determinístico por regex de artigo)
    let extracted: Array<{
      articleRef: string;
      changeKind: "redacao_dada" | "inclusao" | "revogacao";
      summary: string;
      newText: string;
    }> = [];

    try {
      const prompt = `Você é consultor legislativo da Câmara Municipal. Leia o texto promulgado abaixo que altera a norma "${normDoc.title}" e extraia um JSON estrito com o array "changes", onde cada item tem:
- "articleRef": ex. "Art. 40" ou "Art. 125-A"
- "changeKind": "redacao_dada" | "inclusao" | "revogacao"
- "summary": resumo curto (máx 140 chars) do que mudou
- "newText": texto integral consolidado resultante do artigo após a alteração.
Retorne SOMENTE JSON válido {"changes": [...]}.

NORMA ALTERADORA: ${input.amendingNormTitle}
TEXTO:
${cleanSource.slice(0, 8000)}`;

      const aiRes = await callGeminiText({
        systemPrompt:
          "Você é um consultor jurídico legislativo especializado em Consolidação de Leis (LC nº 95/1998).",
        userPrompt: prompt,
        temperature: 0.1,
        responseMimeType: "application/json",
      });
      if (aiRes.ok && aiRes.text) {
        const parsed = extractJsonObject<{ changes?: typeof extracted }>(aiRes.text);
        if (Array.isArray(parsed?.changes) && parsed.changes.length > 0) {
          extracted = parsed.changes;
        }
      }
    } catch {
      extracted = [];
    }

    // Fallback determinístico quando Gemini está indisponível/offline ou texto curto direto
    if (extracted.length === 0) {
      const refMatches = Array.from(cleanSource.matchAll(/Art\.?\s*(\d+[a-zA-Z\-]*[º°]?)/gi));
      const uniqueNums = Array.from(
        new Set(refMatches.map((m) => `Art. ${(m[1] || "").replace(/[º°]/g, "")}`))
      ).slice(0, 5);
      const isRevoke = /\brevog/i.test(cleanSource);
      if (uniqueNums.length > 0) {
        extracted = uniqueNums.map((ref) => ({
          articleRef: ref,
          changeKind: isRevoke ? "revogacao" : "redacao_dada",
          summary: `${isRevoke ? "Revogação" : "Alteração"} identificada em ${input.amendingNormTitle}`,
          newText: cleanSource,
        }));
      }
    }

    if (extracted.length === 0) {
      return {
        success: false,
        error: "Não foram identificados artigos específicos (ex.: 'Art. 40') no texto informado.",
      };
    }

    const toInsert = extracted.map((item) => {
      const normalizedRef = item.articleRef.replace(/[º°]/g, "").trim().toLowerCase();
      const matched = articleNodes.find(
        (n) => n.code_label.replace(/[º°]/g, "").trim().toLowerCase() === normalizedRef
      );
      return {
        chamber_organization_id: chamberId,
        norm_document_id: normDoc.id,
        norm_node_id: matched?.id || null,
        session_id: input.sessionId || null,
        legislative_item_id: input.legislativeItemId || null,
        change_kind: matched ? item.changeKind : ("inclusao" as const),
        target_code_label: item.articleRef,
        amending_norm_title: input.amendingNormTitle.trim(),
        effective_date: input.effectiveDate || new Date().toISOString().slice(0, 10),
        change_summary: item.summary.trim() || `Consolidado por ${input.amendingNormTitle}`,
        proposed_text: item.newText.trim(),
        status: "pending_review" as const,
        created_by: user.id,
      };
    });

    const { data: createdRows, error } = await admin
      .from("norm_consolidation_proposals")
      .insert(toInsert)
      .select("*");

    if (error) return { success: false, error: error.message };
    revalidatePath("/legislativo/livros");
    return { success: true, proposals: (createdRows ?? []) as NormConsolidationProposal[] };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Erro ao gerar propostas de consolidação.",
    };
  }
}

export async function publishNormConsolidationProposalAction(proposalId: string) {
  if (!UUID_REGEX.test(proposalId)) return { success: false, error: "Proposta inválida." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: prop } = await admin
    .from("norm_consolidation_proposals")
    .select("*")
    .eq("id", proposalId)
    .maybeSingle();

  if (!prop) return { success: false, error: "Proposta de consolidação não encontrada." };

  try {
    const { user } = await requireChamberForBooks(prop.chamber_organization_id as string, true);

    if (!prop.norm_node_id) {
      return {
        success: false,
        error: `O dispositivo ${prop.target_code_label} ainda não está vinculado a um nó existente. Utilize "+ Incluir Artigo" em /normas ou vincule manualmente.`,
      };
    }

    const res = await registerNormNodeAmendmentAction({
      normNodeId: prop.norm_node_id as string,
      changeKind: prop.change_kind as "redacao_dada" | "inclusao" | "revogacao" | "suspensao_adi",
      amendingNormTitle: prop.amending_norm_title as string,
      effectiveDate: prop.effective_date as string,
      changeSummary: prop.change_summary as string,
      newText: prop.proposed_text as string,
      sourceLegislativeItemId: prop.legislative_item_id || null,
    });

    if (!res.success) {
      return { success: false, error: res.error || "Erro ao aplicar alteração na árvore viva." };
    }

    await admin
      .from("norm_consolidation_proposals")
      .update({
        status: "published",
        published_at: new Date().toISOString(),
        published_by: user.id,
      })
      .eq("id", proposalId);

    revalidatePath("/legislativo/livros");
    revalidatePath("/normas");
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Erro ao publicar consolidação na norma viva.",
    };
  }
}

export async function dismissNormConsolidationProposalAction(proposalId: string) {
  if (!UUID_REGEX.test(proposalId)) return { success: false, error: "Proposta inválida." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: prop } = await admin
    .from("norm_consolidation_proposals")
    .select("chamber_organization_id")
    .eq("id", proposalId)
    .maybeSingle();
  if (!prop) return { success: false, error: "Proposta não encontrada." };

  try {
    const { user } = await requireChamberForBooks(prop.chamber_organization_id as string, true);
    await admin
      .from("norm_consolidation_proposals")
      .update({ status: "dismissed" })
      .eq("id", proposalId);

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: prop.chamber_organization_id as string,
      organizationId: prop.chamber_organization_id as string,
      entityType: "norm_consolidation_proposal",
      entityId: proposalId,
      action: "cancelled",
      summary: "Proposta de consolidação normativa descartada.",
      actorUserId: user.id,
    });

    revalidatePath("/legislativo/livros");
    revalidatePath("/legislativo/historico");
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao descartar proposta." };
  }
}

export async function updateNormConsolidationProposalAction(
  proposalId: string,
  input: {
    changeSummary: string;
    proposedText: string;
    amendingNormTitle?: string;
    effectiveDate?: string;
  }
) {
  if (!UUID_REGEX.test(proposalId)) return { success: false, error: "Proposta inválida." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: prop } = await admin
    .from("norm_consolidation_proposals")
    .select("*")
    .eq("id", proposalId)
    .maybeSingle();
  if (!prop) return { success: false, error: "Proposta não encontrada." };
  if (prop.status === "published") {
    return { success: false, error: "Proposta já publicada na Norma Viva não pode ser alterada." };
  }

  try {
    const { user } = await requireChamberForBooks(prop.chamber_organization_id as string, true);
    const { data: updated, error } = await admin
      .from("norm_consolidation_proposals")
      .update({
        change_summary: input.changeSummary.trim(),
        proposed_text: input.proposedText.trim(),
        ...(input.amendingNormTitle?.trim() ? { amending_norm_title: input.amendingNormTitle.trim() } : {}),
        ...(input.effectiveDate ? { effective_date: input.effectiveDate } : {}),
      })
      .eq("id", proposalId)
      .select("*")
      .single();
    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: prop.chamber_organization_id as string,
      organizationId: prop.chamber_organization_id as string,
      entityType: "norm_consolidation_proposal",
      entityId: proposalId,
      entityLabel: prop.target_code_label,
      action: "updated",
      summary: `Proposta de consolidação editada (${prop.target_code_label}).`,
      actorUserId: user.id,
    });

    revalidatePath("/legislativo/livros");
    return { success: true, proposal: updated as NormConsolidationProposal };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao editar proposta." };
  }
}

export async function deleteNormConsolidationProposalAction(proposalId: string, reason?: string) {
  if (!UUID_REGEX.test(proposalId)) return { success: false, error: "Proposta inválida." };
  const admin = getAdminSupabase();
  if (!admin) return { success: false, error: "Service role indisponível." };

  const { data: prop } = await admin
    .from("norm_consolidation_proposals")
    .select("*")
    .eq("id", proposalId)
    .maybeSingle();
  if (!prop) return { success: false, error: "Proposta não encontrada." };
  if (prop.status === "published") {
    return { success: false, error: "Proposta já consolidada na Norma Viva não pode ser excluída." };
  }

  try {
    const { user } = await requireChamberForBooks(prop.chamber_organization_id as string, true);
    const { error } = await admin.from("norm_consolidation_proposals").delete().eq("id", proposalId);
    if (error) return { success: false, error: error.message };

    await recordLegislativeHistory(admin, {
      chamberOrganizationId: prop.chamber_organization_id as string,
      organizationId: prop.chamber_organization_id as string,
      entityType: "norm_consolidation_proposal",
      entityId: proposalId,
      entityLabel: prop.target_code_label,
      action: "hard_deleted",
      summary: `Proposta de consolidação removida (${prop.target_code_label}).`,
      reason: reason?.trim() || null,
      beforeSnapshot: { amending_norm_title: prop.amending_norm_title, proposed_text: prop.proposed_text },
      actorUserId: user.id,
    });

    revalidatePath("/legislativo/livros");
    revalidatePath("/legislativo/historico");
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Erro ao remover proposta." };
  }
}
