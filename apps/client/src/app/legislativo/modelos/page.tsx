"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import { createClient } from "../../../lib/supabase/client";
import {
  deleteLegislativeItem,
  listDocumentVersionsAction,
  upsertLegislativeItem,
  type DbLegislativeType,
} from "../../../lib/actions/cabinet-management";
import { JANUARIA_DOCUMENT_STRUCTURES } from "@/lib/legislative/presets/januaria-document-templates";
import { runRedFlagChecker } from "@/lib/legislative/red-flag-checker";
import { buildConfidencePanel } from "@/lib/legislative/confidence-panel";
import { openOfficialDocumentPrintView } from "@/lib/legislative/export";
import { formatDynamicQuorumLabel } from "@/lib/legislative/plenary-rules";
import type { ChamberGovernanceContext, QuorumRule } from "@gabinete360/types";
import {
  Card,
  CardContent,
  Button,
  Input,
  Textarea,
  Badge,
  Modal,
} from "@gabinete360/ui";
import { Scale, Save, Printer, FileText, BookOpen, Sparkles, Loader2, History, Trash2 } from "lucide-react";

const DB_TYPE_TO_TEMPLATE: Record<string, string> = {
  bill_project: "projeto_de_lei",
  bill_ordinary: "projeto_de_lei",
  bill_complementary: "projeto_de_lei_complementar",
  resolution: "projeto_de_resolucao",
  amendment: "proposta_emenda_lom",
  pelom: "proposta_emenda_lom",
  decree: "decreto_legislativo",
  requirement: "requerimento",
  info_request: "pedido_informacao",
  indication: "indicacao",
  motion: "mocao",
  official_letter: "oficio",
};

const DOC_TYPE_TO_DB: Record<string, DbLegislativeType> = {
  projeto_de_lei: "bill_project",
  projeto_de_lei_complementar: "bill_complementary",
  projeto_de_resolucao: "resolution",
  proposta_emenda_lom: "pelom",
  decreto_legislativo: "decree",
  requerimento: "requirement",
  pedido_informacao: "info_request",
  indicacao: "indication",
  mocao: "motion",
  oficio: "official_letter",
};

interface ChamberNormItem {
  id: string;
  norm_code: string;
  norm_title: string;
  code_label: string;
  heading: string;
  path_breadcrumb: string;
  clean_text: string;
}

export default function ModelosLegislativosPage() {
  const { organization, parliamentaryProfile, profile } = useOrganization();
  const [selectedType, setSelectedType] = useState(
    JANUARIA_DOCUMENT_STRUCTURES[0]!.documentType
  );
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [docNumber, setDocNumber] = useState("");
  const [docTitle, setDocTitle] = useState("");
  const [content, setContent] = useState("");
  const [hasJustification, setHasJustification] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<
    Array<{ id: string; type: string; number: string; title: string; summary?: string | null; content?: string | null }>
  >([]);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versionsList, setVersionsList] = useState<
    Array<{ id: string; version_number: number; change_summary?: string | null; content: string; created_at: string }>
  >([]);
  const [deleteDraftTarget, setDeleteDraftTarget] = useState<{ id: string; number: string; title: string } | null>(null);
  const [deleteDraftReason, setDeleteDraftReason] = useState("");
  const [govCtx, setGovCtx] = useState<ChamberGovernanceContext | null>(null);

  const [aiTopic, setAiTopic] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const [normModalOpen, setNormModalOpen] = useState(false);
  const [normSearch, setNormSearch] = useState("");
  const [normFilter, setNormFilter] = useState<"ALL" | "LOM" | "RI">("ALL");
  const [normResults, setNormResults] = useState<ChamberNormItem[]>([]);
  const [loadingNorms, setLoadingNorms] = useState(false);

  const loadDrafts = useCallback(async () => {
    if (!organization?.id) return;
    const supabase = createClient();
    const [draftRes, govRes] = await Promise.all([
      supabase
        .from("legislative_items")
        .select("id, type, number, title, summary, content, status, updated_at")
        .eq("organization_id", organization.id)
        .is("deleted_at", null)
        .in("status", ["draft", "needs_review", "generated"])
        .order("updated_at", { ascending: false })
        .limit(12),
      supabase.rpc("get_chamber_governance_context", { p_org_id: organization.id }),
    ]);
    setDrafts((draftRes.data ?? []) as typeof drafts);
    if (govRes.data) {
      setGovCtx(govRes.data as ChamberGovernanceContext);
    }
  }, [organization?.id]);

  useEffect(() => {
    void loadDrafts();
  }, [loadDrafts]);

  const loadChamberNorms = useCallback(async () => {
    if (!normModalOpen || !organization?.id) return;
    setLoadingNorms(true);
    try {
      const params = new URLSearchParams({
        orgId: organization.id,
        q: normSearch,
        normCode: normFilter,
      });
      const res = await fetch(`/api/normas/search?${params.toString()}`);
      const json = await res.json().catch(() => null);
      if (res.ok && Array.isArray(json?.items)) {
        setNormResults(json.items as ChamberNormItem[]);
      }
    } finally {
      setLoadingNorms(false);
    }
  }, [normModalOpen, organization?.id, normSearch, normFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadChamberNorms();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadChamberNorms]);

  const chamberName =
    govCtx?.chamber?.name ||
    parliamentaryProfile?.chamber_name ||
    organization?.name ||
    "Câmara Municipal";
  const municipalityLabel =
    govCtx?.chamber?.municipality ||
    parliamentaryProfile?.municipality ||
    organization?.municipality ||
    "Município";
  const stateUf = govCtx?.chamber?.state || parliamentaryProfile?.state || organization?.state || "MG";
  const totalSeats = Number(govCtx?.legislature?.total_seats || 9);
  const lomLabel =
    govCtx?.governance_config?.lom_citation_label || `Lei Orgânica de ${municipalityLabel}`;
  const riLabel =
    govCtx?.governance_config?.ri_citation_label || `Regimento Interno da ${chamberName}`;
  const isJanuaria = govCtx?.governance_config?.jurisdiction_key === "januaria-mg";

  const current =
    JANUARIA_DOCUMENT_STRUCTURES.find((d) => d.documentType === selectedType) ??
    JANUARIA_DOCUMENT_STRUCTURES[0]!;

  const redFlags = runRedFlagChecker({
    documentType: current.documentType,
    content,
    hasLocalNormConfigured: true,
    hasJustification,
    profileJurisdiction: "municipal",
    recipientJurisdiction: "municipal",
  });

  const checksCompleted = [
    docNumber.trim().length >= 3,
    docTitle.trim().length >= 8,
    content.trim().length >= 40,
    hasJustification,
  ].filter(Boolean).length;

  const confidence = buildConfidencePanel({
    providedFieldsCount: checksCompleted,
    requiredFieldsCount: 4,
    verifiedSourcesCount: 2,
    unverifiedReferencesCount: 0,
    redFlagsCount: redFlags.length,
  });

  async function handleSaveDraft(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(null);
    setSaveSuccess(null);

    if (!organization?.id) {
      setSaveError("Gabinete ativo não identificado.");
      return;
    }
    if (!docNumber.trim() || !docTitle.trim() || content.trim().length < 20) {
      setSaveError(
        "Informe numeração, ementa/título e redija o texto da minuta (mín. 20 caracteres)."
      );
      return;
    }

    setSaving(true);
    try {
      const authorship =
        parliamentaryProfile?.full_name ||
        parliamentaryProfile?.legislator_name ||
        profile?.display_name ||
        organization.name;

      const res = await upsertLegislativeItem(organization.id, {
        id: editingItemId || undefined,
        type: DOC_TYPE_TO_DB[current.documentType] ?? "indication",
        number: docNumber.trim(),
        title: docTitle.trim(),
        summary: docTitle.trim(),
        content: content.trim(),
        status: "draft",
        authorship,
        is_public: false,
      });

      if (!res.success || !res.data) {
        setSaveError(res.error || "Não foi possível salvar a minuta legislativa.");
        return;
      }

      setEditingItemId(res.data.id);
      setSaveSuccess(
        `Minuta ${res.data.number} salva no banco legislativo com histórico versionado.`
      );
      await loadDrafts();
    } finally {
      setSaving(false);
    }
  }

  const handleLoadSkeleton = () => {
    const titleHeader = docTitle.trim() || "[INSIRA A EMENTA / OBJETO]";
    const numHeader = docNumber.trim() || `S/N/${new Date().getFullYear()}`;
    const skeleton = `${current.draftSections.join("\n\n")}\n\n— Casa: ${chamberName}\n— Referência: ${current.label} nº ${numHeader}\n— Ementa: ${titleHeader}`;
    setContent(skeleton);
  };

  const handlePrintOfficial = () => {
    openOfficialDocumentPrintView({
      title: docTitle.trim() || current.label,
      number: docNumber.trim() || "S/N",
      kindLabel: current.label,
      content: content.trim() || docTitle.trim() || "",
      legislatorName:
        parliamentaryProfile?.legislator_name ||
        profile?.display_name ||
        organization?.name ||
        "Vereador(a)",
      institutionName: chamberName,
      logoUrl: parliamentaryProfile?.logo_url || organization?.avatar_url,
    });
  };

  const handleGenerateWithAi = async () => {
    if (aiTopic.trim().length < 5) {
      setAiError("Descreva o tema com pelo menos 5 caracteres para gerar a minuta com IA.");
      return;
    }
    setAiGenerating(true);
    setAiError(null);
    setAiNotice(null);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const res = await fetch("/api/ia/generate-document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(organization?.id ? { organizationId: organization.id } : {}),
          topic: aiTopic.trim(),
          documentType: selectedType,
          includePack: false,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.document) {
        setAiError(data.error || "Não foi possível gerar a minuta com IA.");
        return;
      }
      if (data.document.selectedDocumentType && DOC_TYPE_TO_DB[data.document.selectedDocumentType]) {
        setSelectedType(data.document.selectedDocumentType);
      }
      setDocNumber(data.document.suggestedNumber || "");
      setDocTitle(data.document.title || "");
      setContent(data.document.fullText || "");
      setHasJustification(true);
      setAiNotice(
        `Minuta gerada (${data.generationMode === "gemini_ai" ? data.model : "Base LOM/RI"} · Completude ${data.confidencePanel?.completenessPercent ?? 100}%). Revise o texto abaixo antes de protocolar.`
      );
    } catch {
      setAiError("Erro de conexão ao consultar o gerador normativo com IA.");
    } finally {
      setAiGenerating(false);
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Atuação Legislativa", href: "/legislativo" },
        { label: "Modelos & Redação LOM/RI", current: true },
      ]}
      topbarActions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setNormModalOpen(true)}
        >
          <BookOpen className="h-3.5 w-3.5 mr-1 text-green" /> Consultar LOM &amp; Regimento
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 shrink-0" />
            <span>
              <strong>Elaboração Regimental — {chamberName} ({municipalityLabel}/{stateUf})</strong> ·{" "}
              {lomLabel} e {riLabel} ({totalSeats} cadeiras).
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setNormModalOpen(true)}
            className="shrink-0"
          >
            <BookOpen className="h-3.5 w-3.5 mr-1" /> Pesquisar Legislação Local
          </Button>
        </div>

        <Card className="border-green/30 bg-card">
          <CardContent className="p-3.5 text-xs space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-green shrink-0">
                <Sparkles className="h-4 w-4" /> Gerar Minuta Completa com IA (LOM + RI):
              </div>
              <Input
                value={aiTopic}
                onChange={(e) => setAiTopic(e.target.value)}
                placeholder="Digite o tópico — ex.: Pavimentação de vias, melhoria de UBS rural ou Pedido de informações..."
                className="flex-1"
              />
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleGenerateWithAi}
                disabled={aiGenerating}
                className="shrink-0"
              >
                {aiGenerating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> Redigindo...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5 mr-1" /> Gerar Minuta IA
                  </>
                )}
              </Button>
            </div>
            {aiError && <div className="text-red text-[11px]">{aiError}</div>}
            {aiNotice && <div className="text-green text-[11px] font-medium">{aiNotice}</div>}
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form onSubmit={handleSaveDraft} className="space-y-4 lg:col-span-2 text-xs">
            <Card>
              <CardContent className="p-4 space-y-4">
                <div>
                  <label className="block font-semibold mb-1">Espécie Documental</label>
                  <select
                    value={selectedType}
                    onChange={(e) => setSelectedType(e.target.value)}
                    className="w-full appearance-none rounded-md border border-line bg-card px-3 py-2 text-xs text-ink"
                  >
                    {JANUARIA_DOCUMENT_STRUCTURES.map((doc) => (
                      <option key={doc.documentType} value={doc.documentType}>
                        {doc.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="rounded-md border border-line bg-paper p-3 text-xs space-y-1">
                  <div>
                    <strong>Base Legal:</strong>{" "}
                    {isJanuaria
                      ? current.legalBasis
                      : `${lomLabel} / ${riLabel} / Técnica Legislativa (LC 95/1998)`}
                  </div>
                  <div>
                    <strong>Quórum na Casa:</strong>{" "}
                    {formatDynamicQuorumLabel(current.quorum as QuorumRule, totalSeats)} ·{" "}
                    <strong>Turnos:</strong> {current.turns} ·{" "}
                    <strong>Prazo Referência:</strong> {current.commissionDeadlineDays} dias
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Numeração *</label>
                    <Input
                      placeholder={`Ex.: MIN-001/${new Date().getFullYear()}`}
                      value={docNumber}
                      onChange={(e) => setDocNumber(e.target.value)}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1">Ementa / Título *</label>
                    <Input
                      placeholder="Resumo oficial da matéria legislativa..."
                      value={docTitle}
                      onChange={(e) => setDocTitle(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold">Minuta / Texto Estruturado *</label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleLoadSkeleton}
                      className="h-7 text-[11px]"
                    >
                      <FileText className="h-3 w-3 mr-1" /> Preencher Estrutura Modelo
                    </Button>
                  </div>
                  <Textarea
                    rows={10}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder={current.draftSections.join("\n")}
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-ink">
                  <input
                    type="checkbox"
                    checked={hasJustification}
                    onChange={(e) => setHasJustification(e.target.checked)}
                  />
                  <span>Justificativa fática e jurídica preenchida</span>
                </label>

                {saveError && (
                  <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700 text-xs">
                    {saveError}
                  </div>
                )}

                {saveSuccess && (
                  <div className="p-2.5 rounded border border-green/30 bg-mint/30 text-green text-xs flex items-center justify-between">
                    <span>{saveSuccess}</span>
                    <Link href="/legislativo" className="font-bold underline">
                      Abrir Legislativo →
                    </Link>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handlePrintOfficial}
                      disabled={!content.trim()}
                    >
                      <Printer className="h-3.5 w-3.5 mr-1" /> Imprimir / PDF Oficial
                    </Button>
                    {editingItemId && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            if (!organization?.id || !editingItemId) return;
                            const res = await listDocumentVersionsAction(organization.id, editingItemId);
                            if (res.success && res.versions) {
                              setVersionsList(res.versions as typeof versionsList);
                            }
                            setVersionsOpen(true);
                          }}
                        >
                          <History className="h-3.5 w-3.5 mr-1" /> Versões
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingItemId(null);
                            setDocNumber("");
                            setDocTitle("");
                            setContent("");
                          }}
                        >
                          Nova Minuta
                        </Button>
                      </>
                    )}
                  </div>
                  <Button type="submit" variant="primary" size="sm" disabled={saving}>
                    <Save className="h-3.5 w-3.5 mr-1" />
                    {saving
                      ? "Salvando Rascunho..."
                      : editingItemId
                        ? "Atualizar Rascunho"
                        : "Salvar Rascunho no Legislativo"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </form>

          <aside className="space-y-4">
            <Card>
              <CardContent className="p-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Completude &amp; Evidências
                </h2>
                <p className="mt-1 text-2xl font-bold font-heading text-ink">
                  {confidence.completenessPercent}%
                </p>
                <p className="text-xs text-muted">{confidence.statusLabel}</p>
                <p className="mt-2 text-[11px] text-muted">{confidence.disclaimer}</p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Alertas de Competência ({municipalityLabel}-{stateUf})
                </h2>
                <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs text-ink">
                  {current.competencyAlerts.map((alert, i) => (
                    <li key={i}>{alert}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Red Flag Checker
                  </h2>
                  <Badge variant={redFlags.length === 0 ? "green" : "amber"}>
                    {redFlags.length}
                  </Badge>
                </div>
                {redFlags.length === 0 ? (
                  <p className="mt-2 text-xs text-green font-medium">
                    Nenhum alerta crítico detectado no texto.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2 text-xs">
                    {redFlags.map((flag) => (
                      <li
                        key={flag.code}
                        className="rounded bg-amber-50 dark:bg-amber-950/30 p-2 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800"
                      >
                        <strong>{flag.title}:</strong> {flag.suggestion}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {drafts.length > 0 && (
              <Card>
                <CardContent className="p-4">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted mb-2">
                    Rascunhos Recentes do Gabinete
                  </h2>
                  <div className="space-y-2">
                    {drafts.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-start justify-between gap-1.5 rounded border border-line bg-paper/40 p-2 hover:bg-mint/20 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            const mappedType = DB_TYPE_TO_TEMPLATE[d.type];
                            if (mappedType && JANUARIA_DOCUMENT_STRUCTURES.some((s) => s.documentType === mappedType)) {
                              setSelectedType(mappedType);
                            }
                            setEditingItemId(d.id);
                            setDocNumber(d.number || "");
                            setDocTitle(d.title || "");
                            setContent(d.content || d.summary || "");
                            setSaveError(null);
                            setSaveSuccess(null);
                          }}
                          className="text-left flex-1 min-w-0 cursor-pointer"
                        >
                          <div className="font-mono text-[11px] font-bold text-ink">{d.number}</div>
                          <div className="text-xs text-muted truncate">{d.title}</div>
                        </button>
                        <button
                          type="button"
                          title="Mover rascunho para lixeira"
                          onClick={() => {
                            setDeleteDraftTarget({ id: d.id, number: d.number, title: d.title });
                            setDeleteDraftReason("");
                          }}
                          className="p-1 text-muted hover:text-red cursor-pointer shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </aside>
        </div>
      </div>

      <Modal
        isOpen={normModalOpen}
        onClose={() => setNormModalOpen(false)}
        title={`Base Normativa Indexada — ${chamberName}`}
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              value={normSearch}
              onChange={(e) => setNormSearch(e.target.value)}
              placeholder="Buscar artigo, comissão, prazo, competência..."
              className="flex-1"
            />
            <div className="flex gap-1 shrink-0">
              {(["ALL", "LOM", "RI"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setNormFilter(code)}
                  className={`px-2.5 py-1.5 rounded border font-semibold cursor-pointer ${
                    normFilter === code
                      ? "bg-green text-white border-green"
                      : "bg-paper text-ink border-line"
                  }`}
                >
                  {code === "ALL" ? "Todas" : code}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-[60vh] overflow-y-auto space-y-2.5 pr-1">
            {loadingNorms ? (
              <div className="p-4 text-center text-muted">Consultando base da Câmara...</div>
            ) : normResults.length === 0 ? (
              <div className="p-4 text-center text-muted space-y-2">
                <p>Nenhum dispositivo encontrado para {chamberName}.</p>
                <Link href="/normas" className="text-green font-semibold underline inline-block">
                  Importar Lei Orgânica / Regimento Interno →
                </Link>
              </div>
            ) : (
              normResults.map((art) => (
                <div
                  key={art.id}
                  className="p-3 rounded-lg border border-line bg-paper space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Badge variant={art.norm_code === "LOM" ? "green" : "blue"}>
                        {art.norm_code}
                      </Badge>
                      <span className="font-mono font-bold text-ink">{art.code_label}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAiTopic(
                          `Elaborar proposição fundamentada em ${art.norm_code} (${art.code_label} — ${art.heading})`
                        );
                        setNormModalOpen(false);
                      }}
                      className="text-[11px] font-semibold text-green hover:underline cursor-pointer"
                    >
                      Usar tema na IA →
                    </button>
                  </div>
                  <div className="font-semibold text-ink">{art.heading || art.path_breadcrumb}</div>
                  <p className="text-muted leading-relaxed line-clamp-3">{art.clean_text}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={versionsOpen}
        onClose={() => setVersionsOpen(false)}
        title={`Versões Salvas da Minuta — ${docNumber || "Rascunho"}`}
      >
        <div className="space-y-2 text-xs max-h-96 overflow-y-auto">
          {versionsList.length === 0 ? (
            <p className="text-muted py-4 text-center">Nenhuma versão registrada ainda.</p>
          ) : (
            versionsList.map((v) => (
              <div key={v.id} className="rounded border border-line p-2.5 space-y-1">
                <div className="flex justify-between text-[11px]">
                  <Badge variant="neutral">v{v.version_number}</Badge>
                  <span className="text-muted">{new Date(v.created_at).toLocaleString("pt-BR")}</span>
                </div>
                {v.change_summary && <div className="font-semibold text-[#176B52]">{v.change_summary}</div>}
                <p className="text-muted whitespace-pre-wrap line-clamp-4">{v.content}</p>
              </div>
            ))
          )}
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(deleteDraftTarget)}
        onClose={() => setDeleteDraftTarget(null)}
        title={`Remover Rascunho — ${deleteDraftTarget?.number || ""}`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!organization?.id || !deleteDraftTarget) return;
            const r = await deleteLegislativeItem(organization.id, deleteDraftTarget.id, deleteDraftReason);
            if (!r.success) {
              setSaveError(r.error || "Erro ao remover rascunho.");
              return;
            }
            if (editingItemId === deleteDraftTarget.id) {
              setEditingItemId(null);
            }
            setDeleteDraftTarget(null);
            setDeleteDraftReason("");
            await loadDrafts();
          }}
          className="space-y-3 text-xs"
        >
          <Input
            label="Motivo (opcional)"
            value={deleteDraftReason}
            onChange={(e) => setDeleteDraftReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setDeleteDraftTarget(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="danger">
              Mover para Lixeira
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
