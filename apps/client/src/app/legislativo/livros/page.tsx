"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ClientShell } from "@/components/client-shell";
import { useOrganization } from "@/lib/tenant/context";
import { OFFICIAL_BOOK_CATALOG } from "@/lib/legislative/official-books-catalog";
import {
  createManualBookEntryAction,
  dismissNormConsolidationProposalAction,
  extractNormAmendmentsProposalAction,
  generateAutographFromAgendaItemAction,
  generateSessionMinutesToBookAction,
  getBookEntryPdfUrlAction,
  getOfficialBooksOverviewAction,
  publishNormConsolidationProposalAction,
} from "@/lib/actions/official-books";
import { openOfficialDocumentPrintView } from "@/lib/legislative/export";
import type {
  ChamberBookCode,
  ChamberBookEntry,
  ChamberOfficialBook,
  NormConsolidationProposal,
  PlenaryAgendaItem,
  PlenarySession,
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
  Textarea,
} from "@gabinete360/ui";
import {
  ArrowLeft,
  BookMarked,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Gavel,
  Plus,
  Printer,
  Scale,
  Sparkles,
  Trash2,
} from "lucide-react";

type PhaseETab = "livros" | "pos_plenario" | "consolidacao";

const ENTRY_STATUS_LABELS: Record<string, { label: string; variant: "neutral" | "green" | "blue" | "amber" }> = {
  draft: { label: "Minuta / 48h", variant: "amber" },
  signed: { label: "Lavrado / Assinado", variant: "green" },
  promulgated: { label: "Promulgado", variant: "blue" },
  archived: { label: "Arquivado", variant: "neutral" },
};

export default function ChamberOfficialBooksPage() {
  const { organization, parliamentaryProfile, profile, isLeadership, canManageChamber } = useOrganization();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [canWriteBooks, setCanWriteBooks] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PhaseETab>("livros");

  const [chamberName, setChamberName] = useState("Câmara Municipal");
  const [books, setBooks] = useState<ChamberOfficialBook[]>([]);
  const [entries, setEntries] = useState<ChamberBookEntry[]>([]);
  const [sessions, setSessions] = useState<PlenarySession[]>([]);
  const [approvedItems, setApprovedItems] = useState<Array<PlenaryAgendaItem & { session_title?: string }>>([]);
  const [proposals, setProposals] = useState<NormConsolidationProposal[]>([]);

  const [selectedBookCode, setSelectedBookCode] = useState<ChamberBookCode>("book_1_atas_plenario");
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [selectedAgendaId, setSelectedAgendaId] = useState("");
  const [autographSendDate, setAutographSendDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [isNewEntryOpen, setIsNewEntryOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    bookCode: "book_9_precedentes_regimentais" as ChamberBookCode,
    title: "",
    summary: "",
    legalBasis: "",
    recordedOn: new Date().toISOString().slice(0, 10),
    fullContent: "",
  });

  const [normForm, setNormForm] = useState({
    normCode: "RI" as "LOM" | "RI",
    amendingNormTitle: "",
    effectiveDate: new Date().toISOString().slice(0, 10),
    sourceText: "",
  });

  const [viewingEntry, setViewingEntry] = useState<ChamberBookEntry | null>(null);

  const loadData = useCallback(async () => {
    if (!organization?.id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getOfficialBooksOverviewAction(organization.id);
      if (!res.success) {
        setError(res.error || "Não foi possível carregar os Livros Oficiais.");
        return;
      }
      if (res.chamberName) setChamberName(res.chamberName);
      setCanWriteBooks(Boolean(res.canWriteBooks || isLeadership || canManageChamber));
      setBooks(res.books ?? []);
      setEntries(res.entries ?? []);
      const sList = res.sessions ?? [];
      setSessions(sList);
      if (!selectedSessionId && sList[0]) setSelectedSessionId(sList[0].id);
      const aList = res.approvedAgendaItems ?? [];
      setApprovedItems(aList);
      if (!selectedAgendaId && aList[0]) setSelectedAgendaId(aList[0].id);
      setProposals(res.proposals ?? []);
    } finally {
      setLoading(false);
    }
  }, [organization?.id, selectedSessionId, selectedAgendaId, isLeadership, canManageChamber]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeBook = useMemo(
    () => books.find((b) => b.book_code === selectedBookCode) ?? books[0] ?? null,
    [books, selectedBookCode]
  );

  const activeBookEntries = useMemo(
    () => entries.filter((e) => e.book_code === selectedBookCode),
    [entries, selectedBookCode]
  );

  const pendingProposals = useMemo(
    () => proposals.filter((p) => p.status === "pending_review"),
    [proposals]
  );

  const handleGenerateMinutes = async () => {
    if (!organization?.id || !selectedSessionId) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await generateSessionMinutesToBookAction(organization.id, selectedSessionId);
      if (!res.success) {
        setError(res.error || "Não foi possível lavrar a Ata.");
        return;
      }
      setSelectedBookCode("book_1_atas_plenario");
      setActiveTab("livros");
      setFeedback(`Ata lavrada no Livro 1 (Assento nº ${res.entry?.entry_number}/${res.entry?.entry_year}) com PDF arquivado.`);
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateAutograph = async () => {
    if (!organization?.id || !selectedAgendaId) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await generateAutographFromAgendaItemAction(
        organization.id,
        selectedAgendaId,
        autographSendDate
      );
      if (!res.success) {
        setError(res.error || "Não foi possível emitir o Autógrafo de Lei.");
        return;
      }
      setSelectedBookCode("book_4_autografos_sancao");
      setActiveTab("livros");
      setFeedback(
        `Autógrafo lavrado no Livro 4 (Assento nº ${res.entry?.entry_number}/${res.entry?.entry_year}) · Prazo Executivo LOM Art. 52 até ${res.executiveDeadline}.`
      );
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveManualEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await createManualBookEntryAction(organization.id, manualForm);
      if (!res.success) {
        setError(res.error || "Não foi possível escriturar o assento.");
        return;
      }
      setSelectedBookCode(manualForm.bookCode);
      setIsNewEntryOpen(false);
      setManualForm({
        bookCode: manualForm.bookCode,
        title: "",
        summary: "",
        legalBasis: "",
        recordedOn: new Date().toISOString().slice(0, 10),
        fullContent: "",
      });
      setFeedback(`Registro nº ${res.entry?.entry_number}/${res.entry?.entry_year} escriturado e arquivado em PDF.`);
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async (entryId: string) => {
    if (!organization?.id) return;
    setBusy(true);
    setError(null);
    try {
      const res = await getBookEntryPdfUrlAction(organization.id, entryId);
      if (!res.success || !res.signedUrl) {
        setError(res.error || "PDF indisponível para este assento.");
        return;
      }
      window.open(res.signedUrl, "_blank", "noopener,noreferrer");
    } finally {
      setBusy(false);
    }
  };

  const handleExtractNormChanges = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await extractNormAmendmentsProposalAction(organization.id, normForm);
      if (!res.success) {
        setError(res.error || "Falha ao analisar alterações na norma.");
        return;
      }
      setFeedback(
        `${res.proposals?.length || 0} proposta(s) de consolidação extraída(s) para revisão antes da publicação em /normas.`
      );
      setNormForm((prev) => ({ ...prev, amendingNormTitle: "", sourceText: "" }));
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handlePublishProposal = async (proposalId: string) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await publishNormConsolidationProposalAction(proposalId);
      if (!res.success) {
        setError(res.error || "Falha ao consolidar proposta.");
        return;
      }
      setFeedback("Alteração consolidada na norma viva (/normas) preservando o texto anterior riscado (<del>).");
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Gestão Legislativa", href: "/legislativo" },
        { label: "Livros Oficiais & Autógrafos", current: true },
      ]}
      topbarActions={
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/legislativo/plenario">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4 mr-1" /> Plenário
            </Button>
          </Link>
          <Link href="/normas">
            <Button variant="secondary" size="sm">
              <Scale className="h-4 w-4 mr-1" /> LOM &amp; Regimento
            </Button>
          </Link>
          {canWriteBooks && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setManualForm((prev) => ({ ...prev, bookCode: selectedBookCode }));
                setIsNewEntryOpen(true);
              }}
            >
              <Plus className="h-4 w-4 mr-1" /> Novo Registro em Livro
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-6">
        {!loading && !canWriteBooks && (
          <NoticeBanner variant="institutional">
            <strong>Modo Consulta:</strong> A escrituração nos Livros Oficiais, autógrafos e consolidação de normas é privativa da Presidência e Secretaria Legislativa.
          </NoticeBanner>
        )}
        {error && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">{error}</div>
        )}
        {feedback && (
          <NoticeBanner variant="info">
            <strong>Escrituração Oficial:</strong> {feedback}
          </NoticeBanner>
        )}

        <div className="flex flex-wrap gap-2 border-b border-line pb-2">
          <Button
            size="sm"
            variant={activeTab === "livros" ? "primary" : "ghost"}
            onClick={() => setActiveTab("livros")}
          >
            <BookMarked className="h-4 w-4 mr-1.5" /> 9 Livros Oficiais (RI Art. 260)
          </Button>
          <Button
            size="sm"
            variant={activeTab === "pos_plenario" ? "primary" : "ghost"}
            onClick={() => setActiveTab("pos_plenario")}
          >
            <FileCheck2 className="h-4 w-4 mr-1.5" /> Lavratura Automática (Ata &amp; Autógrafo)
          </Button>
          <Button
            size="sm"
            variant={activeTab === "consolidacao" ? "primary" : "ghost"}
            onClick={() => setActiveTab("consolidacao")}
          >
            <Sparkles className="h-4 w-4 mr-1.5" /> Consolidação LOM / RI ({pendingProposals.length} pendentes)
          </Button>
        </div>

        {loading ? (
          <SkeletonLoader count={5} />
        ) : activeTab === "livros" ? (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Lista dos 9 Livros da Secretaria */}
            <div className="xl:col-span-4 space-y-2">
              {OFFICIAL_BOOK_CATALOG.map((cat) => {
                const count = entries.filter((e) => e.book_code === cat.book_code).length;
                const active = selectedBookCode === cat.book_code;
                return (
                  <button
                    key={cat.book_code}
                    type="button"
                    onClick={() => setSelectedBookCode(cat.book_code)}
                    className={`w-full text-left rounded-xl border p-3 transition ${
                      active
                        ? "border-green bg-mint/40"
                        : "border-line bg-card hover:bg-surface-muted/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-ink">{cat.title}</span>
                      <Badge variant={active ? "green" : "neutral"}>{count}</Badge>
                    </div>
                    <div className="text-[11px] text-muted mt-0.5">{cat.legal_basis}</div>
                  </button>
                );
              })}
            </div>

            {/* Assentos do Livro Selecionado */}
            <Card className="xl:col-span-8">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">{activeBook?.title || "Livro Oficial"}</CardTitle>
                    <p className="text-xs text-muted mt-0.5">
                      {activeBook?.legal_basis} · {activeBook?.description}
                    </p>
                  </div>
                  {canWriteBooks && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setManualForm((prev) => ({ ...prev, bookCode: selectedBookCode }));
                        setIsNewEntryOpen(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" /> Escriturar neste Livro
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {activeBookEntries.length === 0 ? (
                  <div className="p-8 text-center rounded-lg border border-dashed border-line text-muted">
                    Nenhum assento escriturado neste livro ainda. Use <strong>Lavratura Automática</strong> ou clique em <strong>Escriturar neste Livro</strong>.
                  </div>
                ) : (
                  activeBookEntries.map((entry) => {
                    const st = ENTRY_STATUS_LABELS[entry.status] ?? { label: entry.status, variant: "neutral" as const };
                    return (
                      <div
                        key={entry.id}
                        className="rounded-xl border border-line bg-surface-muted/30 p-3.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="neutral">
                                Folha #{entry.entry_number}/{entry.entry_year}
                              </Badge>
                              <Badge variant={st.variant}>{st.label}</Badge>
                              <span className="text-[11px] text-muted">{entry.recorded_on}</span>
                              {entry.executive_deadline && (
                                <Badge variant="amber">Prazo Executivo: {entry.executive_deadline}</Badge>
                              )}
                            </div>
                            <div className="text-sm font-bold text-ink mt-1">{entry.title}</div>
                            <p className="text-muted mt-0.5">{entry.summary}</p>
                            {entry.artifact_hash && (
                              <div className="text-[10px] font-mono text-muted mt-1">
                                SHA-256: {entry.artifact_hash.slice(0, 24)}...
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setViewingEntry(entry)}
                            >
                              <FileText className="h-3.5 w-3.5 mr-1" /> Ler Teor
                            </Button>
                            {entry.artifact_path && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => void handleDownloadPdf(entry.id)}
                              >
                                <Download className="h-3.5 w-3.5 mr-1" /> PDF Privado
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                openOfficialDocumentPrintView({
                                  title: entry.title,
                                  number: `${entry.entry_number}/${entry.entry_year}`,
                                  kindLabel: activeBook?.title || "Livro Oficial",
                                  content: entry.full_content,
                                  legislatorName:
                                    parliamentaryProfile?.full_name ||
                                    profile?.display_name ||
                                    "Secretaria Legislativa",
                                  institutionName: chamberName,
                                })
                              }
                            >
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </div>
        ) : activeTab === "pos_plenario" ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Gerar Ata de Sessão Plenária */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Gavel className="h-4 w-4 text-green" />
                  Lavrar Ata Oficial da Sessão (Livro 1 · RI Art. 41)
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <p className="text-muted">
                  Consolida automaticamente a lista de presença dos vereadores, o resultado nominal ou secreto das deliberações e os oradores inscritos na Tribuna em PDF privado pronto para disponibilização 48h antes da reunião seguinte (<code>RI Art. 41 § 3º</code>).
                </p>
                <Select
                  label="Sessão Plenária"
                  value={selectedSessionId}
                  onChange={(e) => setSelectedSessionId(e.target.value)}
                >
                  <option value="">Selecione a sessão...</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.status})
                    </option>
                  ))}
                </Select>
                <Button
                  variant="primary"
                  disabled={busy || !selectedSessionId || !canWriteBooks}
                  onClick={handleGenerateMinutes}
                >
                  <FileCheck2 className="h-4 w-4 mr-1.5" /> Lavrar Ata no Livro 1 e Gerar PDF
                </Button>
              </CardContent>
            </Card>

            {/* Emitir Autógrafo de Lei */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <FileText className="h-4 w-4 text-green" />
                  Emitir Autógrafo de Lei p/ Sanção (Livro 4 · RI Art. 237)
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <p className="text-muted">
                  Incorpora automaticamente emendas aprovadas ligadas ao projeto principal, registra no Livro 4 e calcula o prazo constitucional de <strong>15 dias úteis</strong> para sanção ou veto do Prefeito (<code>LOM Art. 52</code>).
                </p>
                <Select
                  label="Matéria Aprovada em Plenário"
                  value={selectedAgendaId}
                  onChange={(e) => setSelectedAgendaId(e.target.value)}
                >
                  <option value="">Selecione matéria aprovada...</option>
                  {approvedItems.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.code_label} — {it.title} ({it.session_title || "Plenário"})
                    </option>
                  ))}
                </Select>
                <Input
                  label="Data de Remessa ao Executivo"
                  type="date"
                  value={autographSendDate}
                  onChange={(e) => setAutographSendDate(e.target.value)}
                />
                <Button
                  variant="primary"
                  disabled={busy || !selectedAgendaId || !canWriteBooks}
                  onClick={handleGenerateAutograph}
                >
                  <CheckCircle2 className="h-4 w-4 mr-1.5" /> Emitir Autógrafo + Calcular 15 Dias Úteis
                </Button>
              </CardContent>
            </Card>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Formulário de Extração Pós-Promulgação */}
            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-green" />
                  Extrair Alterações para LOM / Regimento
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleExtractNormChanges} className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <Select
                      label="Norma Alterada *"
                      value={normForm.normCode}
                      onChange={(e) => setNormForm({ ...normForm, normCode: e.target.value as "LOM" | "RI" })}
                      options={[
                        { value: "RI", label: "Regimento Interno (RI)" },
                        { value: "LOM", label: "Lei Orgânica (LOM)" },
                      ]}
                    />
                    <Input
                      label="Data de Vigência *"
                      type="date"
                      value={normForm.effectiveDate}
                      onChange={(e) => setNormForm({ ...normForm, effectiveDate: e.target.value })}
                      required
                    />
                  </div>
                  <Input
                    label="Ato / Norma Alteradora *"
                    placeholder="Ex.: Emenda à LOM nº 23/2026 ou Resolução nº 04/2026"
                    value={normForm.amendingNormTitle}
                    onChange={(e) => setNormForm({ ...normForm, amendingNormTitle: e.target.value })}
                    required
                  />
                  <Textarea
                    label="Texto Promulgado da Emenda / Resolução *"
                    rows={5}
                    placeholder="Ex.: Art. 1º O Art. 40 do Regimento Interno passa a vigorar com a seguinte redação: ..."
                    value={normForm.sourceText}
                    onChange={(e) => setNormForm({ ...normForm, sourceText: e.target.value })}
                    required
                  />
                  <Button type="submit" variant="primary" disabled={busy || !canWriteBooks}>
                    <Sparkles className="h-4 w-4 mr-1.5" /> Gerar Fila de Consolidação
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Fila de Revisão & Publicação em 1 Clique na /normas */}
            <Card className="lg:col-span-7">
              <CardHeader>
                <CardTitle className="text-sm">
                  Propostas de Atualização nas Normas Vivas ({proposals.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {proposals.length === 0 ? (
                  <div className="p-6 text-center rounded-lg border border-dashed border-line text-muted">
                    Cole o texto de uma PELOM ou Resolução promulgada ao lado para localizar os artigos afetados e publicar na árvore consolidada de <code>/normas</code>.
                  </div>
                ) : (
                  proposals.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-line bg-surface-muted/30 p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="blue">{p.target_code_label}</Badge>
                          <Badge variant={p.status === "published" ? "green" : p.status === "dismissed" ? "neutral" : "amber"}>
                            {p.status === "published"
                              ? "Publicado em /normas"
                              : p.status === "dismissed"
                                ? "Descartado"
                                : "Aguardando Revisão"}
                          </Badge>
                          <span className="text-[11px] text-muted">{p.effective_date}</span>
                        </div>
                        <span className="font-semibold text-ink">{p.amending_norm_title}</span>
                      </div>
                      <p className="text-muted">{p.change_summary}</p>
                      <div className="rounded-lg border border-line bg-surface p-2.5 text-ink whitespace-pre-wrap">
                        {p.proposed_text}
                      </div>

                      {canWriteBooks && p.status === "pending_review" && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busy}
                            onClick={() => void handlePublishProposal(p.id)}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Publicar na Norma Viva (/normas)
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              void dismissNormConsolidationProposalAction(p.id).then(loadData)
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5 mr-1" /> Descartar
                          </Button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      {/* Modal Escriturar Assento Manual em Qualquer dos 9 Livros */}
      <Modal
        isOpen={isNewEntryOpen}
        onClose={() => setIsNewEntryOpen(false)}
        title="Escriturar Registro em Livro Oficial (RI Art. 260)"
        description="A lavratura gera numeração sequencial por livro/ano e arquiva automaticamente o PDF no Storage privado."
      >
        <form onSubmit={handleSaveManualEntry} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Livro Oficial *"
              value={manualForm.bookCode}
              onChange={(e) =>
                setManualForm({ ...manualForm, bookCode: e.target.value as ChamberBookCode })
              }
              options={OFFICIAL_BOOK_CATALOG.map((c) => ({ value: c.book_code, label: c.title }))}
            />
            <Input
              label="Data do Assento *"
              type="date"
              value={manualForm.recordedOn}
              onChange={(e) => setManualForm({ ...manualForm, recordedOn: e.target.value })}
              required
            />
          </div>
          <Input
            label="Título / Epígrafe *"
            placeholder="Ex.: Precedente Regimental nº 01/2026 — Uso da palavra em Questão de Ordem"
            value={manualForm.title}
            onChange={(e) => setManualForm({ ...manualForm, title: e.target.value })}
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Ementa / Resumo"
              value={manualForm.summary}
              onChange={(e) => setManualForm({ ...manualForm, summary: e.target.value })}
            />
            <Input
              label="Base Legal"
              placeholder="Ex.: RI Art. 152 e Art. 260 § 1º, IX"
              value={manualForm.legalBasis}
              onChange={(e) => setManualForm({ ...manualForm, legalBasis: e.target.value })}
            />
          </div>
          <Textarea
            label="Teor Integral do Registro *"
            rows={6}
            value={manualForm.fullContent}
            onChange={(e) => setManualForm({ ...manualForm, fullContent: e.target.value })}
            required
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsNewEntryOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Lavrando Assento..." : "Lavrar Registro & Gerar PDF"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Leitura do Teor Integral */}
      <Modal
        isOpen={Boolean(viewingEntry)}
        onClose={() => setViewingEntry(null)}
        title={viewingEntry?.title || "Assento Oficial"}
        description={
          viewingEntry
            ? `Folha #${viewingEntry.entry_number}/${viewingEntry.entry_year} · ${viewingEntry.recorded_on}`
            : undefined
        }
        size="lg"
      >
        {viewingEntry && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-line bg-surface-muted/40 p-4 whitespace-pre-wrap leading-relaxed text-ink max-h-[60vh] overflow-y-auto">
              {viewingEntry.full_content}
            </div>
            <div className="flex justify-end gap-2">
              {viewingEntry.artifact_path && (
                <Button variant="secondary" size="sm" onClick={() => void handleDownloadPdf(viewingEntry.id)}>
                  <Download className="h-3.5 w-3.5 mr-1" /> Abrir PDF Oficial
                </Button>
              )}
              <Button variant="primary" size="sm" onClick={() => setViewingEntry(null)}>
                Fechar
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </ClientShell>
  );
}
