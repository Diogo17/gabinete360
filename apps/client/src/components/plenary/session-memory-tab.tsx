"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  addPlenaryDiscussionNoteAction,
  deletePlenaryDiscussionNoteAction,
  editPlenaryAgendaItemAction,
  editPlenaryDiscussionNoteAction,
  generateSessionReportAction,
  saveSessionMemorySummaryAction,
} from "../../lib/actions/plenary";
import { generateSessionMinutesToBookAction } from "../../lib/actions/official-books";
import type {
  ChamberCouncilor,
  LegislativeHistoryEvent,
  PlenaryAgendaItem,
  PlenaryDiscussionNote,
  PlenaryDiscussionNoteType,
  PlenarySession,
  PlenarySpeaker,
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
  Select,
  Textarea,
} from "@gabinete360/ui";
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FileCheck2,
  History,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";

const NOTE_TYPE_LABELS: Record<PlenaryDiscussionNoteType, string> = {
  debate_geral: "Debate Geral",
  questao_ordem: "Questão de Ordem",
  encaminhamento: "Encaminhamento",
  emenda_verbal: "Emenda / Destaque Verbal",
  aparte: "Aparte",
  declaracao_voto: "Declaração de Voto",
  decisao_mesa: "Decisão da Presidência / Mesa",
  resumo_tribuna: "Síntese de Tribuna",
  aprovacao_deliberacao: "Deliberação Aprovada",
};

interface SessionMemoryTabProps {
  session: PlenarySession;
  chamberId: string;
  agendaItems: PlenaryAgendaItem[];
  councilors: ChamberCouncilor[];
  speakers: PlenarySpeaker[];
  discussionNotes: PlenaryDiscussionNote[];
  historyEvents: LegislativeHistoryEvent[];
  initialAgendaItemIdForNote?: string | null;
  onConsumeInitialAgendaItem?: () => void;
  onRefresh: () => Promise<void>;
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}

export function SessionMemoryTab({
  session,
  chamberId,
  agendaItems,
  councilors,
  speakers,
  discussionNotes,
  historyEvents,
  initialAgendaItemIdForNote,
  onConsumeInitialAgendaItem,
  onRefresh,
  onFeedback,
  onError,
}: SessionMemoryTabProps) {
  const [busy, setBusy] = useState(false);

  const [sessionSummary, setSessionSummary] = useState(session.session_summary || "");
  const [approvedDecisionsSummary, setApprovedDecisionsSummary] = useState(
    session.approved_decisions_summary || ""
  );

  useEffect(() => {
    setSessionSummary(session.session_summary || "");
    setApprovedDecisionsSummary(session.approved_decisions_summary || "");
  }, [session.session_summary, session.approved_decisions_summary]);

  const [filterAgendaId, setFilterAgendaId] = useState<string>("all");
  const [noteForm, setNoteForm] = useState({
    agendaItemId: "",
    speakerId: "",
    councilorId: "",
    speakerName: "",
    noteType: "debate_geral" as PlenaryDiscussionNoteType,
    title: "",
    content: "",
    isApprovedResolution: false,
  });

  useEffect(() => {
    if (initialAgendaItemIdForNote) {
      setNoteForm((prev) => ({
        ...prev,
        agendaItemId: initialAgendaItemIdForNote,
      }));
      onConsumeInitialAgendaItem?.();
    }
  }, [initialAgendaItemIdForNote, onConsumeInitialAgendaItem]);

  const [editingNote, setEditingNote] = useState<PlenaryDiscussionNote | null>(null);
  const [editNoteForm, setEditNoteForm] = useState({
    agendaItemId: "",
    noteType: "debate_geral" as PlenaryDiscussionNoteType,
    speakerName: "",
    title: "",
    content: "",
    isApprovedResolution: false,
  });

  const [deleteTargetNote, setDeleteTargetNote] = useState<PlenaryDiscussionNote | null>(null);
  const [deleteReason, setDeleteReason] = useState("");

  const [editingItemMemory, setEditingItemMemory] = useState<PlenaryAgendaItem | null>(null);
  const [itemMemoryForm, setItemMemoryForm] = useState({
    discussionSummary: "",
    approvedAmendmentsSummary: "",
    deliberationOutcomeText: "",
  });

  const agendaMap = useMemo(() => new Map(agendaItems.map((a) => [a.id, a])), [agendaItems]);

  const filteredNotes = useMemo(() => {
    if (filterAgendaId === "all") return discussionNotes;
    if (filterAgendaId === "general") return discussionNotes.filter((n) => !n.agenda_item_id);
    return discussionNotes.filter((n) => n.agenda_item_id === filterAgendaId);
  }, [discussionNotes, filterAgendaId]);

  const handleSaveSummary = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await saveSessionMemorySummaryAction(session.id, {
        sessionSummary,
        approvedDecisionsSummary,
      });
      if (!res.success) {
        onError(res.error || "Falha ao salvar memória consolidada da sessão.");
        return;
      }
      onFeedback("Resumo das discussões, encaminhamentos e decisões aprovadas salvo na memória da sessão!");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateAta = async () => {
    setBusy(true);
    try {
      const res = await generateSessionMinutesToBookAction(chamberId, session.id);
      if (!res.success) {
        onError(res.error || "Erro ao lavrar Ata da Sessão no Livro 1.");
        return;
      }
      onFeedback(
        `Ata completa lavrada no Livro 1 (${res.entry?.entry_number}/${res.entry?.entry_year}) incluindo pautas, discussões e deliberações aprovadas!`
      );
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const cou = councilors.find((c) => c.id === noteForm.councilorId);
      const res = await addPlenaryDiscussionNoteAction(session.id, {
        agendaItemId: noteForm.agendaItemId || null,
        speakerId: noteForm.speakerId || null,
        councilorId: noteForm.councilorId || null,
        speakerName: noteForm.speakerName.trim() || cou?.parliamentary_name || null,
        noteType: noteForm.noteType,
        title: noteForm.title.trim() || null,
        content: noteForm.content,
        isApprovedResolution: noteForm.isApprovedResolution,
      });
      if (!res.success) {
        onError(res.error || "Erro ao registrar discussão.");
        return;
      }
      setNoteForm({
        agendaItemId: filterAgendaId !== "all" && filterAgendaId !== "general" ? filterAgendaId : "",
        speakerId: "",
        councilorId: "",
        speakerName: "",
        noteType: "debate_geral",
        title: "",
        content: "",
        isApprovedResolution: false,
      });
      onFeedback("Registro de debate/deliberação salvo com auditoria na linha do tempo!");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNote) return;
    setBusy(true);
    try {
      const res = await editPlenaryDiscussionNoteAction(editingNote.id, {
        agendaItemId: editNoteForm.agendaItemId || null,
        noteType: editNoteForm.noteType,
        speakerName: editNoteForm.speakerName.trim() || null,
        title: editNoteForm.title.trim() || null,
        content: editNoteForm.content,
        isApprovedResolution: editNoteForm.isApprovedResolution,
      });
      if (!res.success) {
        onError(res.error || "Erro ao editar nota.");
        return;
      }
      setEditingNote(null);
      onFeedback("Registro de discussão atualizado!");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTargetNote) return;
    setBusy(true);
    try {
      const res = await deletePlenaryDiscussionNoteAction(deleteTargetNote.id, deleteReason);
      if (!res.success) {
        onError(res.error || "Erro ao excluir nota.");
        return;
      }
      setDeleteTargetNote(null);
      setDeleteReason("");
      onFeedback("Nota movida para o Histórico/Lixeira preservando auditoria.");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveItemMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItemMemory) return;
    setBusy(true);
    try {
      const res = await editPlenaryAgendaItemAction(editingItemMemory.id, {
        discussionSummary: itemMemoryForm.discussionSummary,
        approvedAmendmentsSummary: itemMemoryForm.approvedAmendmentsSummary,
        deliberationOutcomeText: itemMemoryForm.deliberationOutcomeText,
      });
      if (!res.success) {
        onError(res.error || "Erro ao salvar memória da matéria.");
        return;
      }
      setEditingItemMemory(null);
      onFeedback(`Registro deliberativo de ${editingItemMemory.code_label} atualizado!`);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* A. Repositório Oficial de Discussões & Decisões Aprovadas da Sessão */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-[#176B52]" />
              Memória Oficial da Sessão — Discussões &amp; Decisões Aprovadas
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/legislativo/livros">
                <Button type="button" size="sm" variant="ghost">
                  <BookOpen className="h-3.5 w-3.5 mr-1" /> Livro 1 (Atas)
                </Button>
              </Link>
              <Link href={`/legislativo/historico?sessionId=${session.id}`}>
                <Button type="button" size="sm" variant="ghost">
                  <History className="h-3.5 w-3.5 mr-1" /> Repositório Histórico
                </Button>
              </Link>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await generateSessionReportAction(session.id);
                    if (!res.success || !res.report) {
                      onError(res.error || "Erro ao gerar relatório consolidado.");
                      return;
                    }
                    onFeedback(
                      `Relatório oficial da sessão consolidado (SHA-256 ${res.report.reportHash.slice(0, 12).toUpperCase()}).`
                    );
                    await onRefresh();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <RefreshCw className="h-3.5 w-3.5 mr-1" /> Consolidar Relatório
              </Button>
              <a
                href={`/api/legislative/sessions/${session.id}/report?format=pdf&regenerate=1`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button type="button" size="sm" variant="secondary">
                  <Download className="h-3.5 w-3.5 mr-1" /> Relatório PDF
                </Button>
              </a>
              <a
                href={`/api/legislative/sessions/${session.id}/report?format=json&regenerate=1`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button type="button" size="sm" variant="ghost">
                  JSON
                </Button>
              </a>
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void handleGenerateAta()}>
                <BookOpen className="h-3.5 w-3.5 mr-1" /> Lavrar Ata c/ Discussões (Livro 1)
              </Button>
            </div>
          </div>
          {session.final_report_json && Boolean((session.final_report_json as Record<string, unknown>).reportHash) && (
            <div className="mt-2 rounded-lg border border-[#176B52]/30 bg-[#176B52]/5 px-3 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
              <span className="text-ink font-medium">
                Último relatório consolidado em{" "}
                {new Date(String((session.final_report_json as Record<string, unknown>).generatedAt || session.updated_at)).toLocaleString("pt-BR")}
              </span>
              <span className="font-mono text-muted">
                SHA-256: {String((session.final_report_json as Record<string, unknown>).reportHash).slice(0, 16).toUpperCase()}...
              </span>
            </div>
          )}
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveSummary} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <Textarea
                label="Síntese Geral do que foi Discutido em Plenário"
                rows={4}
                placeholder="Resuma os principais debates, apartes, solicitações de informação, acordos de liderança e encaminhamentos da reunião..."
                value={sessionSummary}
                onChange={(e) => setSessionSummary(e.target.value)}
              />
              <Textarea
                label="Decisões, Requerimentos & Emendas Efetivamente Aprovados"
                rows={4}
                placeholder="Consolide aqui as matérias aprovadas, compromissos firmados pela Mesa Diretora e encaminhamentos definitivos ao Executivo..."
                value={approvedDecisionsSummary}
                onChange={(e) => setApprovedDecisionsSummary(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-muted">
                Ao salvar, o sistema gera snapshot completo (quórum, placares, notas e tribuna) e grava na trilha imutável da Casa.
                {session.final_report_json && " Último dossiê congelado disponível."}
              </span>
              <Button type="submit" size="sm" variant="primary" disabled={busy}>
                <Save className="h-3.5 w-3.5 mr-1" /> Salvar Memória Consolidada da Sessão
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* B. Cadastro & Linha de Discussões e Encaminhamentos */}
        <Card className="xl:col-span-7">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <MessageSquarePlus className="h-4 w-4 text-[#176B52]" />
                Ata Analítica de Debates, Questões de Ordem &amp; Emendas Verbais ({discussionNotes.length})
              </CardTitle>
              <Select
                value={filterAgendaId}
                onChange={(e) => setFilterAgendaId(e.target.value)}
                className="w-full sm:w-56"
              >
                <option value="all">Todas as matérias e debates</option>
                <option value="general">Apenas debates gerais da sessão</option>
                {agendaItems.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.code_label} — {ag.title}
                  </option>
                ))}
              </Select>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <form
              onSubmit={handleCreateNote}
              className="rounded-xl border border-line bg-surface-muted/30 p-3 space-y-2.5"
            >
              <div className="font-semibold text-ink">Registrar Nova Discussão ou Encaminhamento</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Select
                  label="Natureza do Registro"
                  value={noteForm.noteType}
                  onChange={(e) =>
                    setNoteForm({ ...noteForm, noteType: e.target.value as PlenaryDiscussionNoteType })
                  }
                  options={Object.entries(NOTE_TYPE_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                />
                <Select
                  label="Vincular à Matéria (Opcional)"
                  value={noteForm.agendaItemId}
                  onChange={(e) => setNoteForm({ ...noteForm, agendaItemId: e.target.value })}
                >
                  <option value="">Debate geral da sessão</option>
                  {agendaItems.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.code_label} — {ag.title}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Parlamentar / Autor"
                  value={noteForm.councilorId}
                  onChange={(e) => {
                    const cou = councilors.find((c) => c.id === e.target.value);
                    setNoteForm({
                      ...noteForm,
                      councilorId: e.target.value,
                      speakerName: cou?.parliamentary_name || noteForm.speakerName,
                    });
                  }}
                >
                  <option value="">Mesa / Outro / Geral</option>
                  {councilors.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.parliamentary_name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Input
                  label="Orador / Proponente"
                  placeholder="Ex.: Vereador Bill / Presidência"
                  value={noteForm.speakerName}
                  onChange={(e) => setNoteForm({ ...noteForm, speakerName: e.target.value })}
                />
                <Input
                  label="Título / Tópico"
                  placeholder="Ex.: Questão de Ordem Art. 152"
                  value={noteForm.title}
                  onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })}
                />
                {speakers.length > 0 && (
                  <Select
                    label="Fala da Tribuna (Opcional)"
                    value={noteForm.speakerId}
                    onChange={(e) => setNoteForm({ ...noteForm, speakerId: e.target.value })}
                  >
                    <option value="">Sem vínculo direto...</option>
                    {speakers.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        #{sp.order_index} · {sp.speaker_name}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              <Textarea
                label="Conteúdo Discutido / Texto do Encaminhamento *"
                rows={3}
                placeholder="Descreva objetivamente o argumento, emenda verbal apresentada, parecer oral ou decisão proclamada..."
                value={noteForm.content}
                onChange={(e) => setNoteForm({ ...noteForm, content: e.target.value })}
                required
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 cursor-pointer font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={noteForm.isApprovedResolution}
                    onChange={(e) =>
                      setNoteForm({ ...noteForm, isApprovedResolution: e.target.checked })
                    }
                    className="accent-[#176B52]"
                  />
                  <span>Marcar como Deliberação / Encaminhamento Aprovado</span>
                </label>
                <Button type="submit" size="sm" variant="primary" disabled={busy}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Salvar Registro na Ata
                </Button>
              </div>
            </form>

            {filteredNotes.length === 0 ? (
              <div className="p-6 text-center rounded-lg border border-dashed border-line text-muted">
                Nenhum debate ou nota registrada para este filtro ainda.
              </div>
            ) : (
              <div className="space-y-2">
                {filteredNotes.map((dn) => {
                  const ag = dn.agenda_item_id ? agendaMap.get(dn.agenda_item_id) : null;
                  return (
                    <div
                      key={dn.id}
                      className={`rounded-xl border p-3 space-y-1.5 ${
                        dn.is_approved_resolution
                          ? "border-[#176B52]/50 bg-[#176B52]/5"
                          : "border-line bg-card"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="blue">{NOTE_TYPE_LABELS[dn.note_type]}</Badge>
                          {dn.is_approved_resolution && (
                            <Badge variant="green">
                              <CheckCircle2 className="h-3 w-3 mr-1" /> Aprovado em Plenário
                            </Badge>
                          )}
                          {ag && <Badge variant="neutral">{ag.code_label}</Badge>}
                          {dn.speaker_name && (
                            <span className="font-semibold text-ink">{dn.speaker_name}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[10px] text-muted mr-1">
                            {new Date(dn.created_at).toLocaleTimeString("pt-BR", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            title="Editar nota"
                            onClick={() => {
                              setEditingNote(dn);
                              setEditNoteForm({
                                agendaItemId: dn.agenda_item_id || "",
                                noteType: dn.note_type,
                                speakerName: dn.speaker_name || "",
                                title: dn.title || "",
                                content: dn.content,
                                isApprovedResolution: dn.is_approved_resolution,
                              });
                            }}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            title="Remover para histórico"
                            onClick={() => {
                              setDeleteTargetNote(dn);
                              setDeleteReason("");
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red" />
                          </Button>
                        </div>
                      </div>
                      {dn.title && <div className="font-bold text-ink">{dn.title}</div>}
                      <p className="text-muted whitespace-pre-wrap leading-relaxed">{dn.content}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* C & D: Deliberações por Matéria + Trilha Imutável da Sessão */}
        <div className="xl:col-span-5 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#176B52]" />
                Síntese por Matéria Deliberada ({agendaItems.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs max-h-[360px] overflow-y-auto">
              {agendaItems.length === 0 ? (
                <p className="text-muted">Nenhuma matéria inserida na Ordem do Dia.</p>
              ) : (
                agendaItems.map((it) => (
                  <div key={it.id} className="rounded-lg border border-line bg-surface-muted/30 p-2.5 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-bold text-ink">
                        {it.code_label} — {it.title}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingItemMemory(it);
                          setItemMemoryForm({
                            discussionSummary: it.discussion_summary || "",
                            approvedAmendmentsSummary: it.approved_amendments_summary || "",
                            deliberationOutcomeText: it.deliberation_outcome_text || "",
                          });
                        }}
                      >
                        <Edit3 className="h-3.5 w-3.5 mr-1" /> Anotar
                      </Button>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px]">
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
                      <span className="text-muted">
                        SIM {it.votes_yes} · NÃO {it.votes_no} · ABST {it.votes_abstain}
                      </span>
                      {Array.isArray(it.voted_rollup_json) && it.voted_rollup_json.length > 0 && (
                        <Badge variant="neutral">{it.voted_rollup_json.length} votos congelados</Badge>
                      )}
                    </div>
                    {it.discussion_summary && (
                      <p className="text-[11px] text-muted">
                        <strong>Debate:</strong> {it.discussion_summary}
                      </p>
                    )}
                    {it.approved_amendments_summary && (
                      <p className="text-[11px] text-[#176B52]">
                        <strong>Emendas:</strong> {it.approved_amendments_summary}
                      </p>
                    )}
                    {it.deliberation_outcome_text && (
                      <p className="text-[11px] text-ink">
                        <strong>Deliberação:</strong> {it.deliberation_outcome_text}
                      </p>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#176B52]" />
                Linha do Tempo Auditável da Sessão ({historyEvents.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs max-h-[340px] overflow-y-auto">
              {historyEvents.length === 0 ? (
                <p className="text-muted">Os eventos desta sessão aparecerão aqui em ordem cronológica.</p>
              ) : (
                historyEvents.map((ev) => (
                  <div key={ev.id} className="rounded-lg border border-line bg-paper p-2.5 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <Badge variant={ev.action === "soft_deleted" || ev.action === "cancelled" ? "red" : ev.action === "restored" ? "green" : "neutral"}>
                        {ev.action}
                      </Badge>
                      <span className="text-[10px] text-muted">
                        {new Date(ev.created_at).toLocaleString("pt-BR")}
                      </span>
                    </div>
                    <div className="font-medium text-ink">{ev.summary}</div>
                    <div className="text-[10px] text-muted">
                      {ev.entity_label ? `${ev.entity_label} · ` : ""}
                      Por: {ev.actor_name || "Mesa / Sistema"}
                      {ev.reason ? ` · Motivo: ${ev.reason}` : ""}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Modal Editar Nota de Discussão */}
      <Modal
        isOpen={Boolean(editingNote)}
        onClose={() => setEditingNote(null)}
        title="Editar Registro de Discussão"
      >
        <form onSubmit={handleSaveEditNote} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Select
              label="Natureza"
              value={editNoteForm.noteType}
              onChange={(e) =>
                setEditNoteForm({ ...editNoteForm, noteType: e.target.value as PlenaryDiscussionNoteType })
              }
              options={Object.entries(NOTE_TYPE_LABELS).map(([k, v]) => ({ value: k, label: v }))}
            />
            <Select
              label="Matéria Vinculada"
              value={editNoteForm.agendaItemId}
              onChange={(e) => setEditNoteForm({ ...editNoteForm, agendaItemId: e.target.value })}
            >
              <option value="">Debate geral da sessão</option>
              {agendaItems.map((ag) => (
                <option key={ag.id} value={ag.id}>
                  {ag.code_label} — {ag.title}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Input
              label="Orador / Proponente"
              value={editNoteForm.speakerName}
              onChange={(e) => setEditNoteForm({ ...editNoteForm, speakerName: e.target.value })}
            />
            <Input
              label="Título / Tópico"
              value={editNoteForm.title}
              onChange={(e) => setEditNoteForm({ ...editNoteForm, title: e.target.value })}
            />
          </div>
          <Textarea
            label="Conteúdo *"
            rows={4}
            value={editNoteForm.content}
            onChange={(e) => setEditNoteForm({ ...editNoteForm, content: e.target.value })}
            required
          />
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={editNoteForm.isApprovedResolution}
              onChange={(e) =>
                setEditNoteForm({ ...editNoteForm, isApprovedResolution: e.target.checked })
              }
              className="accent-[#176B52]"
            />
            <span>Marcar como Deliberação / Encaminhamento Aprovado</span>
          </label>
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setEditingNote(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Salvar Alterações
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Excluir Nota de Discussão */}
      <Modal
        isOpen={Boolean(deleteTargetNote)}
        onClose={() => setDeleteTargetNote(null)}
        title="Remover Registro de Discussão"
        description="O registro será movido para a trilha de auditoria sem perda histórica."
      >
        <form onSubmit={handleConfirmDeleteNote} className="space-y-3 text-xs">
          <Input
            label="Justificativa / Motivo (opcional)"
            placeholder="Ex.: Registro duplicado ou lançado na matéria incorreta"
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setDeleteTargetNote(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="danger" disabled={busy}>
              Confirmar Remoção
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Anotar Memória por Matéria */}
      <Modal
        isOpen={Boolean(editingItemMemory)}
        onClose={() => setEditingItemMemory(null)}
        title={`Memória Deliberativa — ${editingItemMemory?.code_label || ""}`}
      >
        <form onSubmit={handleSaveItemMemory} className="space-y-3 text-xs">
          <Textarea
            label="Resumo do que foi discutido sobre esta matéria"
            rows={3}
            value={itemMemoryForm.discussionSummary}
            onChange={(e) =>
              setItemMemoryForm({ ...itemMemoryForm, discussionSummary: e.target.value })
            }
          />
          <Textarea
            label="Emendas / Destaques / Subemendas aprovados"
            rows={3}
            value={itemMemoryForm.approvedAmendmentsSummary}
            onChange={(e) =>
              setItemMemoryForm({ ...itemMemoryForm, approvedAmendmentsSummary: e.target.value })
            }
          />
          <Textarea
            label="Texto final da deliberação / despacho da Mesa"
            rows={3}
            value={itemMemoryForm.deliberationOutcomeText}
            onChange={(e) =>
              setItemMemoryForm({ ...itemMemoryForm, deliberationOutcomeText: e.target.value })
            }
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setEditingItemMemory(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Salvar na Memória da Matéria
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
