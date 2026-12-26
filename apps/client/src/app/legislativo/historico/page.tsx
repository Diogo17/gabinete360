"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ClientShell } from "@/components/client-shell";
import { useOrganization } from "@/lib/tenant/context";
import {
  getLegislativeHistoryOverviewAction,
  getSessionMemoryDossierAction,
  restoreLegislativeEntityAction,
  type TrashCandidateItem,
} from "@/lib/actions/legislative-history";
import { generateSessionReportAction } from "@/lib/actions/plenary";
import { PLENARY_SESSION_TYPE_LABELS } from "@/lib/legislative/plenary-rules";
import type {
  ChamberBookEntry,
  LegislativeHistoryEntityType,
  LegislativeHistoryEvent,
  PlenaryAgendaItem,
  PlenaryAttendance,
  PlenaryDiscussionNote,
  PlenarySession,
  PlenarySpeaker,
  PlenaryVote,
} from "@gabinete360/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Modal,
  NoticeBanner,
  Select,
  SkeletonLoader,
} from "@gabinete360/ui";
import {
  ArchiveRestore,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  Gavel,
  History,
  MessageSquare,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";

type HubTab = "sessions" | "timeline" | "trash";

const ENTITY_LABELS: Record<string, string> = {
  plenary_session: "Sessão Plenária",
  plenary_agenda_item: "Item de Pauta",
  plenary_discussion_note: "Nota de Discussão",
  plenary_vote: "Voto em Plenário",
  plenary_speaker: "Orador da Tribuna",
  plenary_display: "Telão / Painel",
  plenary_display_preset: "Preset de Telão",
  plenary_attendance: "Presença",
  plenary_mesa_candidate: "Candidatura da Mesa",
  legislative_item: "Propositura",
  amendment: "Emenda Impositiva",
  protocol: "Protocolo",
  recipient: "Destinatário",
  deadline: "Prazo Regimental",
  book_entry: "Livro Oficial",
  norm_consolidation_proposal: "Consolidação Normativa",
  norm_document: "Norma Viva (LOM/RI)",
  norm_node: "Artigo / Dispositivo",
  councilor: "Vereador(a)",
  mesa_term: "Mandato Mesa Diretora",
  legislature: "Legislatura",
  governance_config: "Governança da Câmara",
  pdf_ingestion: "Importação PDF",
};

const ACTION_LABELS: Record<string, { label: string; variant: "neutral" | "green" | "amber" | "red" | "blue" }> = {
  created: { label: "Criado", variant: "green" },
  updated: { label: "Editado", variant: "blue" },
  soft_deleted: { label: "Lixeira / Arquivado", variant: "red" },
  restored: { label: "Restaurado", variant: "green" },
  hard_deleted: { label: "Excluído", variant: "red" },
  status_changed: { label: "Status", variant: "neutral" },
  discussion_recorded: { label: "Discussão", variant: "blue" },
  vote_cast: { label: "Voto", variant: "neutral" },
  vote_reset: { label: "Votos Zerados", variant: "amber" },
  vote_rectified: { label: "Votação Retificada", variant: "amber" },
  display_updated: { label: "Telão", variant: "neutral" },
  norm_projected: { label: "Norma Projetada", variant: "blue" },
  book_recorded: { label: "Livro Escriturado", variant: "green" },
  book_rectified: { label: "Livro Retificado", variant: "amber" },
  signed: { label: "Assinado", variant: "green" },
  cancelled: { label: "Cancelado", variant: "red" },
  reordered: { label: "Reordenado", variant: "neutral" },
  consolidated: { label: "Consolidado", variant: "green" },
};

function HistoricoContent() {
  const searchParams = useSearchParams();
  const initialSessionId = searchParams.get("sessionId") || "";
  const { organization } = useOrganization();

  const [tab, setTab] = useState<HubTab>("sessions");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [chamberName, setChamberName] = useState("Câmara Municipal");
  const [canControl, setCanControl] = useState(false);
  const [events, setEvents] = useState<LegislativeHistoryEvent[]>([]);
  const [sessions, setSessions] = useState<
    Array<
      PlenarySession & {
        agendaCount: number;
        discussionCount: number;
        approvedCount: number;
      }
    >
  >([]);
  const [trashItems, setTrashItems] = useState<TrashCandidateItem[]>([]);

  // Filtros
  const [entityFilter, setEntityFilter] = useState("all");
  const [actionFilter, setActionFilter] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);

  // Dossiê de Sessão
  const [selectedSessionId, setSelectedSessionId] = useState<string>(initialSessionId);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [dossier, setDossier] = useState<{
    session: PlenarySession;
    chamberName: string;
    attendance: Array<PlenaryAttendance & { parliamentary_name?: string; party?: string | null }>;
    agendaItems: PlenaryAgendaItem[];
    votes: PlenaryVote[];
    discussionNotes: PlenaryDiscussionNote[];
    speakers: PlenarySpeaker[];
    bookEntries: ChamberBookEntry[];
    historyEvents: LegislativeHistoryEvent[];
  } | null>(null);

  // Restauração
  const [restoreTarget, setRestoreTarget] = useState<TrashCandidateItem | null>(null);
  const [restoreReason, setRestoreReason] = useState("");

  const loadOverview = useCallback(async () => {
    if (!organization?.id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getLegislativeHistoryOverviewAction(organization.id, {
        entityType: entityFilter,
        action: actionFilter,
        search: searchTerm,
        limit: 180,
      });
      if (!res.success) {
        setError(res.error || "Não foi possível carregar o histórico legislativo.");
        return;
      }
      setChamberName(res.chamberName || "Câmara Municipal");
      setCanControl(Boolean(res.canControl));
      setEvents(res.events ?? []);
      setSessions(res.sessions ?? []);
      setTrashItems(res.trashItems ?? []);
      setSelectedSessionId((prev) => prev || initialSessionId || res.sessions?.[0]?.id || "");
    } finally {
      setLoading(false);
    }
  }, [organization?.id, entityFilter, actionFilter, searchTerm, initialSessionId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const loadDossier = useCallback(async (sid: string) => {
    if (!sid) {
      setDossier(null);
      return;
    }
    setDossierLoading(true);
    try {
      const res = await getSessionMemoryDossierAction(sid);
      if (res.success && res.session) {
        setDossier({
          session: res.session,
          chamberName: res.chamberName || "Câmara Municipal",
          attendance: res.attendance ?? [],
          agendaItems: res.agendaItems ?? [],
          votes: res.votes ?? [],
          discussionNotes: res.discussionNotes ?? [],
          speakers: res.speakers ?? [],
          bookEntries: res.bookEntries ?? [],
          historyEvents: res.historyEvents ?? [],
        });
      }
    } finally {
      setDossierLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSessionId) {
      void loadDossier(selectedSessionId);
    }
  }, [selectedSessionId, loadDossier]);

  const filteredSessions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.session_summary || "").toLowerCase().includes(q) ||
        (s.approved_decisions_summary || "").toLowerCase().includes(q)
    );
  }, [sessions, searchTerm]);

  const handleConfirmRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !restoreTarget) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await restoreLegislativeEntityAction(
        organization.id,
        restoreTarget.entityType as LegislativeHistoryEntityType,
        restoreTarget.entityId,
        restoreReason
      );
      if (!res.success) {
        setError(res.error || "Não foi possível restaurar o registro.");
        return;
      }
      setFeedback(`Registro restaurado com sucesso: ${restoreTarget.label}`);
      setRestoreTarget(null);
      setRestoreReason("");
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handlePrintDossier = () => {
    if (!dossier) return;
    const win = window.open("", "_blank", "width=960,height=800");
    if (!win) return;

    const escapeHtml = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    const presentList = dossier.attendance
      .filter((a) => a.status === "presente")
      .map((a) => a.parliamentary_name || "Vereador")
      .join(", ");

    const agendaHtml = dossier.agendaItems
      .map(
        (it) => `<div style="border:1px solid #d1d5db; padding:10px; margin-bottom:10px; border-radius:6px;">
          <strong>${escapeHtml(it.code_label)} — ${escapeHtml(it.title)}</strong>
          <div style="font-size:12px; color:#374151; margin-top:4px;">
            Status: <strong>${escapeHtml(it.voting_status)}</strong> | SIM ${it.votes_yes} / NÃO ${it.votes_no} / ABST ${it.votes_abstain}
          </div>
          ${it.discussion_summary ? `<p style="font-size:12px;"><strong>Discussões:</strong> ${escapeHtml(it.discussion_summary)}</p>` : ""}
          ${it.approved_amendments_summary ? `<p style="font-size:12px;"><strong>Emendas aprovadas:</strong> ${escapeHtml(it.approved_amendments_summary)}</p>` : ""}
          ${it.deliberation_outcome_text ? `<p style="font-size:12px;"><strong>Deliberação:</strong> ${escapeHtml(it.deliberation_outcome_text)}</p>` : ""}
          ${it.result_notes ? `<p style="font-size:12px; color:#047857;">${escapeHtml(it.result_notes)}</p>` : ""}
        </div>`
      )
      .join("");

    const notesHtml = dossier.discussionNotes
      .map(
        (dn) => `<li style="margin-bottom:6px; font-size:12px;">
          <strong>[${escapeHtml(dn.note_type)}]${dn.speaker_name ? ` ${escapeHtml(dn.speaker_name)}` : ""}:</strong>
          ${dn.title ? `<em>${escapeHtml(dn.title)}</em> — ` : ""}${escapeHtml(dn.content)}
          ${dn.is_approved_resolution ? " <strong>(DELIBERAÇÃO APROVADA)</strong>" : ""}
        </li>`
      )
      .join("");

    win.document.write(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Dossiê da Sessão — ${escapeHtml(dossier.session.title)}</title>
  <style>
    body { font-family: Georgia, serif; margin: 32px; color: #111827; line-height: 1.5; }
    h1, h2 { margin: 4px 0; text-align: center; }
    h1 { font-size: 18px; text-transform: uppercase; }
    h2 { font-size: 14px; color: #374151; }
    h3 { margin-top: 22px; font-size: 14px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }
  </style>
</head>
<body>
  <h1>${escapeHtml(dossier.chamberName)}</h1>
  <h2>Dossiê Completo de Discussões e Aprovações — ${escapeHtml(dossier.session.title)}</h2>
  <p style="font-size:12px; text-align:center;">Data: ${new Date(dossier.session.scheduled_for).toLocaleString("pt-BR")} | Presentes: ${escapeHtml(presentList || "Nenhum registrado")}</p>
  ${dossier.session.session_summary ? `<h3>1. Síntese Geral da Sessão</h3><p style="font-size:12px;">${escapeHtml(dossier.session.session_summary)}</p>` : ""}
  ${dossier.session.approved_decisions_summary ? `<h3>2. Decisões e Encaminhamentos Aprovados</h3><p style="font-size:12px;">${escapeHtml(dossier.session.approved_decisions_summary)}</p>` : ""}
  <h3>3. Ordem do Dia &amp; Resultados</h3>
  ${agendaHtml || "<p style='font-size:12px;'>Sem matérias na pauta.</p>"}
  <h3>4. Atas Analíticas de Debates &amp; Questões de Ordem</h3>
  <ul>${notesHtml || "<li style='font-size:12px;'>Sem notas registradas.</li>"}</ul>
</body>
</html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Gestão Legislativa", href: "/legislativo" },
        { label: "Histórico, Memória & Lixeira", current: true },
      ]}
      topbarActions={
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/legislativo">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4 mr-1" /> Legislativo
            </Button>
          </Link>
          <Link href="/legislativo/plenario">
            <Button variant="secondary" size="sm">
              <Gavel className="h-4 w-4 mr-1" /> Plenário Digital
            </Button>
          </Link>
          <Link href="/legislativo/livros">
            <Button variant="secondary" size="sm">
              <BookOpen className="h-4 w-4 mr-1" /> Livros &amp; Atas
            </Button>
          </Link>
        </div>
      }
    >
      <div className="space-y-5">
        <NoticeBanner variant="info">
          <strong>Memória Legislativa &amp; Auditoria Imutável:</strong> Tudo o que é criado, discutido, aprovado, editado, retificado ou removido em Plenário e nos demais módulos fica preservado nesta central com trilha cronológica protegida e Lixeira restaurável.
        </NoticeBanner>

        {error && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">{error}</div>
        )}
        {feedback && (
          <div className="p-3 rounded-lg border border-[#176B52]/40 bg-[#176B52]/10 text-xs text-[#34D399]">
            {feedback}
          </div>
        )}

        {/* Barra de Navegação e Busca */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-line pb-3">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={tab === "sessions" ? "primary" : "ghost"}
              onClick={() => setTab("sessions")}
            >
              <MessageSquare className="h-4 w-4 mr-1.5" /> Memória das Sessões ({sessions.length})
            </Button>
            <Button
              size="sm"
              variant={tab === "timeline" ? "primary" : "ghost"}
              onClick={() => setTab("timeline")}
            >
              <History className="h-4 w-4 mr-1.5" /> Auditoria Antes / Depois ({events.length})
            </Button>
            <Button
              size="sm"
              variant={tab === "trash" ? "primary" : "ghost"}
              onClick={() => setTab("trash")}
            >
              <ArchiveRestore className="h-4 w-4 mr-1.5" /> Lixeira &amp; Restauração ({trashItems.length})
            </Button>
          </div>

          <div className="flex items-center gap-2 w-full lg:w-72">
            <Input
              placeholder="Buscar sessões, matérias, atores..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
        </div>

        {loading ? (
          <SkeletonLoader count={6} />
        ) : (
          <>
            {/* ABA 1: MEMÓRIA DAS SESSÕES */}
            {tab === "sessions" && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <Card className="xl:col-span-4">
                  <CardHeader>
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Gavel className="h-4 w-4 text-[#176B52]" />
                      Sessões Registradas ({filteredSessions.length})
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs max-h-[680px] overflow-y-auto">
                    {filteredSessions.length === 0 ? (
                      <p className="text-muted py-4 text-center">Nenhuma sessão encontrada.</p>
                    ) : (
                      filteredSessions.map((s) => {
                        const isSelected = selectedSessionId === s.id;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setSelectedSessionId(s.id)}
                            className={`w-full text-left rounded-xl border p-3 space-y-1 transition cursor-pointer ${
                              isSelected
                                ? "border-[#176B52] bg-[#176B52]/10"
                                : "border-line bg-surface-muted/30 hover:bg-surface-muted/60"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <Badge variant={s.deleted_at ? "red" : s.status === "closed" ? "green" : "neutral"}>
                                {s.deleted_at ? "Arquivada" : s.status}
                              </Badge>
                              <span className="text-[10px] text-muted">
                                {new Date(s.scheduled_for).toLocaleDateString("pt-BR")}
                              </span>
                            </div>
                            <div className="font-bold text-ink">{s.title}</div>
                            <div className="text-[11px] text-muted">
                              {PLENARY_SESSION_TYPE_LABELS[s.session_type]} · Pautas: {s.agendaCount} ({s.approvedCount} aprov.) · Discussões: {s.discussionCount}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </CardContent>
                </Card>

                <Card className="xl:col-span-8">
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <FileText className="h-4 w-4 text-[#176B52]" />
                        {dossier ? `Dossiê da Sessão — ${dossier.session.title}` : "Selecione uma Sessão"}
                      </CardTitle>
                      {dossier && (
                        <div className="flex flex-wrap gap-2">
                          <Link href={`/legislativo/plenario/${dossier.session.id}/mesa`}>
                            <Button size="sm" variant="secondary">
                              Abrir Console da Mesa
                            </Button>
                          </Link>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              setError(null);
                              try {
                                const res = await generateSessionReportAction(dossier.session.id);
                                if (!res.success || !res.report) {
                                  setError(res.error || "Erro ao gerar relatório consolidado.");
                                  return;
                                }
                                setFeedback(
                                  `Relatório da sessão consolidado (SHA-256 ${res.report.reportHash.slice(0, 12).toUpperCase()}).`
                                );
                                await loadDossier(dossier.session.id);
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Atualizar Relatório
                          </Button>
                          <a
                            href={`/api/legislative/sessions/${dossier.session.id}/report?format=pdf&regenerate=1`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Button size="sm" variant="primary">
                              <Download className="h-3.5 w-3.5 mr-1" /> Baixar PDF Oficial
                            </Button>
                          </a>
                          <a
                            href={`/api/legislative/sessions/${dossier.session.id}/report?format=json&regenerate=1`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Button size="sm" variant="ghost">
                              JSON
                            </Button>
                          </a>
                          <Button size="sm" variant="outline" onClick={handlePrintDossier}>
                            <Printer className="h-3.5 w-3.5 mr-1" /> Imprimir Dossiê
                          </Button>
                        </div>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 text-xs">
                    {dossierLoading ? (
                      <SkeletonLoader count={4} />
                    ) : !dossier ? (
                      <div className="p-8 text-center text-muted border border-dashed border-line rounded-lg">
                        Escolha uma sessão ao lado para consultar tudo o que foi discutido, aprovado, votado e lavrado.
                      </div>
                    ) : (
                      <>
                        {/* Resumo e Aprovações */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="rounded-lg border border-line bg-surface-muted/30 p-3 space-y-1">
                            <div className="font-bold text-ink">Síntese Geral das Discussões</div>
                            <p className="text-muted whitespace-pre-wrap">
                              {dossier.session.session_summary || "Nenhuma síntese geral registrada ainda no Console da Mesa."}
                            </p>
                          </div>
                          <div className="rounded-lg border border-[#176B52]/40 bg-[#176B52]/5 p-3 space-y-1">
                            <div className="font-bold text-[#34D399]">Decisões e Encaminhamentos Aprovados</div>
                            <p className="text-ink whitespace-pre-wrap">
                              {dossier.session.approved_decisions_summary || "Nenhuma decisão consolidada registrada ainda."}
                            </p>
                          </div>
                        </div>

                        {/* Presença */}
                        <div className="rounded-lg border border-line p-3 space-y-1.5">
                          <div className="font-bold text-ink">
                            Presença Registrada ({dossier.attendance.filter((a) => a.status === "presente").length} presentes / {dossier.attendance.length} cadeiras)
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {dossier.attendance.map((att) => (
                              <Badge
                                key={att.id}
                                variant={
                                  att.status === "presente"
                                    ? "green"
                                    : att.status === "licenciado"
                                      ? "amber"
                                      : att.status === "impedido"
                                        ? "blue"
                                        : "neutral"
                                }
                              >
                                {att.parliamentary_name || "Vereador"} ({att.status})
                              </Badge>
                            ))}
                          </div>
                        </div>

                        {/* Ordem do Dia Deliberada */}
                        <div className="space-y-2">
                          <div className="font-bold text-ink">
                            Ordem do Dia &amp; Resultados ({dossier.agendaItems.length})
                          </div>
                          {dossier.agendaItems.map((it) => (
                            <div
                              key={it.id}
                              className={`rounded-lg border p-3 space-y-1 ${
                                it.deleted_at ? "border-red/30 bg-red/5" : "border-line bg-card"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-ink">
                                  {it.code_label} — {it.title}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  {it.deleted_at && <Badge variant="red">Removida da pauta</Badge>}
                                  <Badge
                                    variant={
                                      it.voting_status === "approved"
                                        ? "green"
                                        : it.voting_status === "rejected"
                                          ? "red"
                                          : "neutral"
                                    }
                                  >
                                    {it.voting_status}
                                  </Badge>
                                </div>
                              </div>
                              <div className="text-[11px] text-muted">
                                Placar: SIM {it.votes_yes} · NÃO {it.votes_no} · ABST {it.votes_abstain}
                              </div>
                              {it.discussion_summary && (
                                <p className="text-muted">
                                  <strong>Debate:</strong> {it.discussion_summary}
                                </p>
                              )}
                              {it.approved_amendments_summary && (
                                <p className="text-[#34D399]">
                                  <strong>Emendas aprovadas:</strong> {it.approved_amendments_summary}
                                </p>
                              )}
                              {it.deliberation_outcome_text && (
                                <p className="text-ink">
                                  <strong>Deliberação final:</strong> {it.deliberation_outcome_text}
                                </p>
                              )}
                              {it.result_notes && <p className="text-[#34D399]">{it.result_notes}</p>}
                            </div>
                          ))}
                        </div>

                        {/* Notas de Discussão & Atas */}
                        <div className="space-y-2">
                          <div className="font-bold text-ink">
                            Notas Analíticas de Debate ({dossier.discussionNotes.length})
                          </div>
                          {dossier.discussionNotes.length === 0 ? (
                            <p className="text-muted">Sem notas registradas para esta sessão.</p>
                          ) : (
                            dossier.discussionNotes.map((dn) => (
                              <div key={dn.id} className="rounded-lg border border-line bg-surface-muted/30 p-2.5 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Badge variant="blue">{dn.note_type}</Badge>
                                  {dn.is_approved_resolution && <Badge variant="green">Aprovado</Badge>}
                                  {dn.speaker_name && <span className="font-semibold">{dn.speaker_name}</span>}
                                  {dn.title && <span className="text-ink font-medium">{dn.title}</span>}
                                </div>
                                <p className="text-muted whitespace-pre-wrap">{dn.content}</p>
                              </div>
                            ))
                          )}
                        </div>

                        {/* Atas/Autógrafos vinculados */}
                        {dossier.bookEntries.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="font-bold text-ink">
                              Registros em Livros Oficiais ({dossier.bookEntries.length})
                            </div>
                            {dossier.bookEntries.map((be) => (
                              <div key={be.id} className="rounded-lg border border-line p-2.5 flex items-center justify-between gap-2">
                                <div>
                                  <div className="font-semibold text-ink">{be.title}</div>
                                  <div className="text-[11px] text-muted">
                                    {be.book_code} · Assento {be.entry_number}/{be.entry_year} ({be.status})
                                  </div>
                                </div>
                                <Link href="/legislativo/livros">
                                  <Button size="sm" variant="ghost">
                                    Ver nos Livros
                                  </Button>
                                </Link>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

            {/* ABA 2: AUDITORIA IMUTÁVEL ANTES / DEPOIS */}
            {tab === "timeline" && (
              <Card>
                <CardHeader>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-[#176B52]" />
                      Trilha Imutável de Alterações legislativas ({events.length})
                    </CardTitle>
                    <div className="flex flex-wrap gap-2">
                      <Select
                        value={entityFilter}
                        onChange={(e) => setEntityFilter(e.target.value)}
                        className="w-44"
                      >
                        <option value="all">Todas as entidades</option>
                        {Object.entries(ENTITY_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </Select>
                      <Select
                        value={actionFilter}
                        onChange={(e) => setActionFilter(e.target.value)}
                        className="w-40"
                      >
                        <option value="all">Todas as ações</option>
                        {Object.entries(ACTION_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  {events.length === 0 ? (
                    <div className="p-8 text-center rounded-lg border border-dashed border-line text-muted">
                      Nenhum evento registrado com os filtros selecionados.
                    </div>
                  ) : (
                    events.map((ev) => {
                      const act = ACTION_LABELS[ev.action] || { label: ev.action, variant: "neutral" as const };
                      const isExpanded = expandedEventId === ev.id;
                      const hasDiff = Boolean(ev.before_snapshot || ev.after_snapshot);
                      return (
                        <div key={ev.id} className="rounded-xl border border-line bg-surface-muted/30 p-3 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={act.variant}>{act.label}</Badge>
                              <Badge variant="neutral">{ENTITY_LABELS[ev.entity_type] || ev.entity_type}</Badge>
                              {ev.entity_label && <span className="font-bold text-ink">{ev.entity_label}</span>}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-muted">
                              <span>{new Date(ev.created_at).toLocaleString("pt-BR")}</span>
                              {hasDiff && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setExpandedEventId(isExpanded ? null : ev.id)}
                                >
                                  <Eye className="h-3.5 w-3.5 mr-1" /> {isExpanded ? "Ocultar JSON" : "Antes / Depois"}
                                </Button>
                              )}
                            </div>
                          </div>
                          <div className="text-ink font-medium">{ev.summary}</div>
                          <div className="text-[11px] text-muted">
                            Autor: {ev.actor_name || "Sistema / Câmara"}
                            {ev.actor_role ? ` (${ev.actor_role})` : ""}
                            {ev.reason ? ` · Motivo: ${ev.reason}` : ""}
                          </div>
                          {isExpanded && hasDiff && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2 border-t border-line">
                              <div className="rounded bg-paper p-2 border border-line overflow-x-auto">
                                <div className="font-bold text-[10px] uppercase text-red mb-1">Snapshot Anterior</div>
                                <pre className="text-[10px] text-muted whitespace-pre-wrap">
                                  {JSON.stringify(ev.before_snapshot ?? {}, null, 2)}
                                </pre>
                              </div>
                              <div className="rounded bg-paper p-2 border border-line overflow-x-auto">
                                <div className="font-bold text-[10px] uppercase text-[#34D399] mb-1">Snapshot Posterior</div>
                                <pre className="text-[10px] text-ink whitespace-pre-wrap">
                                  {JSON.stringify(ev.after_snapshot ?? {}, null, 2)}
                                </pre>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>
            )}

            {/* ABA 3: LIXEIRA & RESTAURAÇÃO */}
            {tab === "trash" && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Trash2 className="h-4 w-4 text-red" />
                    Arquivo &amp; Lixeira Restaurável ({trashItems.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  {trashItems.length === 0 ? (
                    <div className="p-8 text-center rounded-lg border border-dashed border-line text-muted">
                      A lixeira está vazia no momento. Registros excluídos com segurança aparecem aqui para restauração auditada.
                    </div>
                  ) : (
                    trashItems.map((item) => (
                      <div
                        key={`${item.entityType}:${item.entityId}`}
                        className="rounded-xl border border-line bg-surface-muted/30 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="red">{ENTITY_LABELS[item.entityType] || item.entityType}</Badge>
                            <span className="font-bold text-ink">{item.label}</span>
                          </div>
                          <div className="text-[11px] text-muted">
                            {item.subtitle}
                            {item.deletedAt ? ` · Removido em ${new Date(item.deletedAt).toLocaleString("pt-BR")}` : ""}
                            {item.deleteReason ? ` · Motivo: ${item.deleteReason}` : ""}
                          </div>
                        </div>
                        {canControl && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => {
                              setRestoreTarget(item);
                              setRestoreReason("");
                            }}
                          >
                            <RotateCcw className="h-3.5 w-3.5 mr-1" /> Restaurar Registro
                          </Button>
                        )}
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>

      {/* Modal Confirmar Restauração */}
      <Modal
        isOpen={Boolean(restoreTarget)}
        onClose={() => setRestoreTarget(null)}
        title={`Restaurar Registro — ${restoreTarget?.label || ""}`}
        description="O registro voltará às listas ativas e a restauração será gravada na trilha de auditoria."
      >
        <form onSubmit={handleConfirmRestore} className="space-y-3 text-xs">
          <Input
            label="Justificativa / Motivo da Restauração (opcional)"
            placeholder="Ex.: Despacho de reativação pela Presidência"
            value={restoreReason}
            onChange={(e) => setRestoreReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setRestoreTarget(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Confirmar Restauração
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}

export default function LegislativoHistoricoPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-muted">Carregando repositório histórico...</div>}>
      <HistoricoContent />
    </Suspense>
  );
}
