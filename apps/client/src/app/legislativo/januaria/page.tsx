"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import { createClient } from "../../../lib/supabase/client";
import {
  upsertLegislativeItem,
  type DbLegislativeType,
} from "../../../lib/actions/cabinet-management";
import { JANUARIA_DOCUMENT_STRUCTURES } from "@/lib/legislative/presets/januaria-document-templates";
import { JANUARIA_MG_LEGAL_PRESET } from "@/lib/legislative/presets/januaria-mg";
import { runRedFlagChecker } from "@/lib/legislative/red-flag-checker";
import { buildConfidencePanel } from "@/lib/legislative/confidence-panel";
import { openOfficialDocumentPrintView } from "@/lib/legislative/export";
import { JANUARIA_NORM_ARTICLES } from "@/lib/legislative/presets/januaria-norm-articles";
import {
  Card,
  CardContent,
  Button,
  Input,
  Textarea,
  Badge,
  Modal,
} from "@gabinete360/ui";
import { Scale, Save, Printer, FileText, BookOpen, Sparkles, Loader2 } from "lucide-react";

const DOC_TYPE_TO_DB: Record<string, DbLegislativeType> = {
  projeto_de_lei: "bill_project",
  projeto_de_lei_complementar: "bill_project",
  projeto_de_resolucao: "resolution",
  proposta_emenda_lom: "amendment",
  decreto_legislativo: "decree",
  requerimento: "requirement",
  pedido_informacao: "requirement",
  indicacao: "indication",
  mocao: "motion",
  oficio: "indication",
};

const QUORUM_LABELS: Record<string, string> = {
  maioria_simples: "Maioria Simples",
  maioria_absoluta: "Maioria Absoluta (8 de 15 votos)",
  dois_tercos: "2/3 dos Membros (10 de 15 votos)",
};

export default function JanuariaDocumentosPage() {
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
  const [drafts, setDrafts] = useState<any[]>([]);
  const [aiTopic, setAiTopic] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [normModalOpen, setNormModalOpen] = useState(false);
  const [normSearch, setNormSearch] = useState("");
  const [normFilter, setNormFilter] = useState<"ALL" | "LOM" | "RI">("ALL");

  const loadDrafts = useCallback(async () => {
    if (!organization?.id) return;
    const supabase = createClient();
    const { data } = await supabase
      .from("legislative_items")
      .select("id, type, number, title, summary, content, status, updated_at")
      .eq("organization_id", organization.id)
      .in("status", ["draft", "needs_review", "generated"])
      .order("updated_at", { ascending: false })
      .limit(8);
    setDrafts(data ?? []);
  }, [organization?.id]);

  useEffect(() => {
    void loadDrafts();
  }, [loadDrafts]);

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
    const numHeader = docNumber.trim() || "___/2026";
    const skeleton = `${current.draftSections.join("\n\n")}\n\n— Referência: ${current.label} nº ${numHeader}\n— Ementa: ${titleHeader}`;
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
      institutionName:
        parliamentaryProfile?.chamber_name || JANUARIA_MG_LEGAL_PRESET.institutionName,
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

  const filteredNormArticles = JANUARIA_NORM_ARTICLES.filter((art) => {
    if (normFilter !== "ALL" && art.normCode !== normFilter) return false;
    const q = normSearch.trim().toLowerCase();
    if (!q) return true;
    return [art.articleRef, art.chapterTitle, art.summary, art.fullText, ...art.topicTags]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Atuação Legislativa", href: "/legislativo" },
        { label: "Modelos Januária-MG", current: true },
      ]}
      topbarActions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setNormModalOpen(true)}
        >
          <BookOpen className="h-3.5 w-3.5 mr-1 text-green" /> Consultar LOM & Regimento
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 shrink-0" />
            <span>
              <strong>Elaboração Regimental — Câmara Municipal de Januária-MG</strong> · LOM nº 1/1990 (até Emenda 22/2024) e Regimento Interno nº 1/1990 (até Resolução 2/2024).
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setNormModalOpen(true)}
            className="shrink-0"
          >
            <BookOpen className="h-3.5 w-3.5 mr-1" /> 16 Blocos Indexados (LOM/RI)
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
                placeholder="Digite só o tópico — ex.: Patrolamento em Brejo do Amparo ou Pedido de informação sobre UBS..."
                className="flex-1"
              />
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleGenerateWithAi}
                disabled={aiGenerating || aiTopic.trim().length < 5}
                className="shrink-0"
              >
                {aiGenerating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> Gerando...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5 mr-1" /> Gerar com IA
                  </>
                )}
              </Button>
            </div>
            {aiError && (
              <div className="p-2 rounded border border-red-200 bg-red-50 text-red-700">
                {aiError}
              </div>
            )}
            {aiNotice && (
              <div className="p-2 rounded border border-green/30 bg-mint/30 text-green font-medium">
                {aiNotice}
              </div>
            )}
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
                    <strong>Base Legal:</strong> {current.legalBasis}
                  </div>
                  <div>
                    <strong>Quórum:</strong> {QUORUM_LABELS[current.quorum] || current.quorum} · <strong>Turnos:</strong> {current.turns} ·{" "}
                    <strong>Prazo Comissão:</strong> {current.commissionDeadlineDays} dias
                  </div>
                  {parliamentaryProfile?.municipality &&
                    parliamentaryProfile.municipality.toLowerCase() !== "januária" && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-400">
                        Preset normativo ativo: Câmara Municipal de Januária-MG (adapte numeração/normas se estiver atuando em {parliamentaryProfile.municipality}).
                      </div>
                    )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Numeração *</label>
                    <Input
                      placeholder="Ex.: MIN-001/2026"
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
                    <Button type="button" variant="ghost" size="sm" onClick={handleLoadSkeleton} className="h-7 text-[11px]">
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
                    <Button type="button" variant="outline" size="sm" onClick={handlePrintOfficial} disabled={!content.trim()}>
                      <Printer className="h-3.5 w-3.5 mr-1" /> Imprimir / PDF Oficial
                    </Button>
                    {editingItemId && (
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
                    )}
                  </div>
                  <Button type="submit" variant="primary" size="sm" disabled={saving}>
                    <Save className="h-3.5 w-3.5 mr-1" />
                    {saving ? "Salvando Rascunho..." : editingItemId ? "Atualizar Rascunho" : "Salvar Rascunho no Legislativo"}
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
                  Alertas de Competência (Januária-MG)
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
                      <li key={flag.code} className="rounded bg-amber-50 dark:bg-amber-950/30 p-2 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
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
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setEditingItemId(d.id);
                          setDocNumber(d.number || "");
                          setDocTitle(d.title || "");
                          setContent(d.content || d.summary || "");
                          setSaveError(null);
                          setSaveSuccess(null);
                        }}
                        className="w-full text-left rounded border border-line bg-paper/40 p-2 hover:bg-mint/20 transition-colors cursor-pointer"
                      >
                        <div className="font-mono text-[11px] font-bold text-ink">{d.number}</div>
                        <div className="text-xs text-muted truncate">{d.title}</div>
                      </button>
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
        title="Base Normativa Indexada — Januária-MG (LOM nº 1/1990 & RI nº 1/1990)"
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              value={normSearch}
              onChange={(e) => setNormSearch(e.target.value)}
              placeholder="Buscar por artigo, distrito, comissão, prazo, saúde, emenda..."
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
            {filteredNormArticles.map((art) => (
              <div
                key={art.articleRef}
                className="p-3 rounded-lg border border-line bg-paper space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Badge variant={art.normCode === "LOM" ? "green" : "blue"}>
                      {art.normCode}
                    </Badge>
                    <span className="font-mono font-bold text-ink">{art.articleRef}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAiTopic(
                        `Elaborar proposição fundamentada em ${art.articleRef} (${art.chapterTitle})`
                      );
                      setNormModalOpen(false);
                    }}
                    className="text-[11px] font-semibold text-green hover:underline cursor-pointer"
                  >
                    Usar tema na IA →
                  </button>
                </div>
                <div className="font-semibold text-ink">{art.chapterTitle}</div>
                <p className="text-muted leading-relaxed">{art.summary}</p>
                <details className="text-[11px] text-ink">
                  <summary className="cursor-pointer font-medium text-green">
                    Ver dispositivo consolidado
                  </summary>
                  <p className="mt-1 p-2 rounded bg-white border border-line leading-relaxed">
                    {art.fullText}
                  </p>
                </details>
              </div>
            ))}
          </div>
        </div>
      </Modal>
    </ClientShell>
  );
}
