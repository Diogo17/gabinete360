"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Select,
  Textarea,
} from "@gabinete360/ui";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle,
  Copy,
  FileCheck2,
  Loader2,
  Printer,
  Save,
  Scale,
  Sparkles,
} from "lucide-react";
import {
  upsertLegislativeItem,
  type DbLegislativeType,
} from "@/lib/actions/cabinet-management";
import { openOfficialDocumentPrintView } from "@/lib/legislative/export";
import { createClient } from "@/lib/supabase/client";
import type { RedFlagFinding } from "@/lib/legislative/red-flag-checker";
import type { CompetencyAlert } from "@/lib/legislative/competency";
import type { ConfidencePanelSummary } from "@/lib/legislative/confidence-panel";
import type { DocumentPackItem } from "@/lib/legislative/document-packs";

const DOC_TYPE_OPTIONS = [
  { value: "auto", label: "Automático pela LOM e Regimento Interno da Casa" },
  { value: "indicacao", label: "Indicação (obra, serviço ou reparo urbano/rural)" },
  { value: "requerimento", label: "Requerimento ao Plenário / Presidência" },
  { value: "pedido_informacao", label: "Pedido de Informações (Prazo LOM)" },
  { value: "mocao", label: "Moção (Aplauso, Pesar, Apoio ou Repúdio)" },
  { value: "projeto_de_lei", label: "Projeto de Lei Ordinária (PL)" },
  { value: "projeto_de_lei_complementar", label: "Projeto de Lei Complementar (PLC)" },
  { value: "proposta_emenda_lom", label: "Proposta de Emenda à LOM (2/3 / 2 turnos)" },
  { value: "projeto_de_resolucao", label: "Projeto de Resolução (RI)" },
  { value: "decreto_legislativo", label: "Decreto Legislativo (Homenagem / Privativo)" },
  { value: "oficio", label: "Ofício Parlamentar / Fiscalização" },
];

export interface DocumentGeneratorPanelProps {
  organizationId?: string;
  initialTopic?: string;
  initialSourceType?: "manual" | "demand" | "inspection" | "participation";
  initialSourceId?: string;
  initialDocumentType?: string;
}

interface GeneratedDocResponse {
  success: boolean;
  generationMode: "gemini_ai" | "normative_fallback";
  model: string;
  aiFallbackReason?: string;
  document: {
    selectedDocumentType: string;
    documentTypeLabel: string;
    dbLegislativeType: DbLegislativeType;
    suggestedNumber: string;
    year: number;
    title: string;
    ementa: string;
    recipientName: string;
    recipientInstitution: string;
    fullText: string;
    justificationSummary: string;
    citedNorms: Array<{ normCode: string; articleRef: string; rationale: string }>;
    commissionRoute: string;
    proceduralDeadline: string;
    quorumAndTurns: string;
    requiredAttachments: string[];
    tribunaTalkingPoints: string[];
    legislatorName: string;
    chamberName: string;
  };
  redFlags: RedFlagFinding[];
  competencyAlerts: CompetencyAlert[];
  confidencePanel: ConfidencePanelSummary;
  documentPack: DocumentPackItem[];
  normArticlesUsed: Array<{
    normCode: string;
    articleRef: string;
    chapterTitle: string;
    summary: string;
  }>;
  contextSummary: {
    hasSourceLink: boolean;
    recentDemandsCount: number;
    recentInspectionsCount: number;
    recentLegislativeCount: number;
  };
}

export function DocumentGeneratorPanel({
  organizationId,
  initialTopic = "",
  initialSourceType = "manual",
  initialSourceId,
  initialDocumentType = "auto",
}: DocumentGeneratorPanelProps) {
  const [topic, setTopic] = useState(initialTopic);
  const [documentType, setDocumentType] = useState(initialDocumentType);
  const [district, setDistrict] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [urgencyNote, setUrgencyNote] = useState("");
  const [includePack, setIncludePack] = useState(true);

  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [result, setResult] = useState<GeneratedDocResponse | null>(null);
  const [chamberDistricts, setChamberDistricts] = useState<string[]>([]);

  useEffect(() => {
    if (!organizationId) return;
    let active = true;
    const supabase = createClient();
    (async () => {
      const { data } = await supabase.rpc("get_chamber_governance_context", {
        p_org_id: organizationId,
      });
      if (!active) return;
      const districts = (data as any)?.governance_config?.districts_regions;
      if (Array.isArray(districts)) {
        setChamberDistricts(districts.map(String).filter(Boolean).slice(0, 8));
      }
    })();
    return () => {
      active = false;
    };
  }, [organizationId]);

  const [editableNumber, setEditableNumber] = useState("");
  const [editableTitle, setEditableTitle] = useState("");
  const [editableFullText, setEditableFullText] = useState("");

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ text: string; href: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (initialTopic) {
      setTopic(initialTopic);
    }
  }, [initialTopic]);

  const handleGenerate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (topic.trim().length < 5) {
      setGenError("Descreva o tema, demanda ou objetivo com pelo menos 5 caracteres.");
      return;
    }

    setGenerating(true);
    setGenError(null);
    setSaveMessage(null);
    setSaveError(null);

    try {
      const res = await fetch("/api/ia/generate-document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(organizationId ? { organizationId } : {}),
          topic: topic.trim(),
          documentType,
          ...(district.trim() ? { districtOrNeighborhood: district.trim() } : {}),
          ...(beneficiary.trim() ? { beneficiaryOrTarget: beneficiary.trim() } : {}),
          ...(urgencyNote.trim() ? { urgencyNote: urgencyNote.trim() } : {}),
          includePack,
          sourceType: initialSourceId ? initialSourceType : "manual",
          ...(initialSourceId ? { sourceId: initialSourceId } : {}),
        }),
      });

      const data = (await res.json()) as GeneratedDocResponse & { error?: string };
      if (!res.ok || !data.success) {
        setGenError(data.error || "Não foi possível gerar a documentação legislativa.");
        return;
      }

      setResult(data);
      setEditableNumber(data.document.suggestedNumber);
      setEditableTitle(data.document.title);
      setEditableFullText(data.document.fullText);
    } catch {
      setGenError("Falha de conexão ao gerar a proposição com IA.");
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveToLegislative = async () => {
    if (!result || !organizationId || !editableFullText.trim()) return;
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      const res = await upsertLegislativeItem(organizationId, {
        type: result.document.dbLegislativeType,
        number: editableNumber.trim() || result.document.suggestedNumber,
        year: result.document.year,
        title: editableTitle.trim() || result.document.title,
        summary: result.document.ementa,
        content: editableFullText,
        status: "draft",
        is_public: false,
      });
      if (!res.success) {
        setSaveError(res.error || "Não foi possível salvar em Gestão Legislativa.");
        return;
      }
      setSaveMessage({
        text: `Proposição ${editableNumber.trim() || result.document.suggestedNumber} salva como rascunho em Produção Legislativa.`,
        href: "/legislativo",
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePrint = () => {
    if (!result) return;
    openOfficialDocumentPrintView({
      title: editableTitle || result.document.title,
      number: editableNumber || result.document.suggestedNumber,
      kindLabel: result.document.documentTypeLabel,
      content: editableFullText || result.document.fullText,
      legislatorName: result.document.legislatorName,
      institutionName: result.document.chamberName,
    });
  };

  const handleCopy = async () => {
    if (!editableFullText.trim()) return;
    await navigator.clipboard.writeText(editableFullText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      <Card className="xl:col-span-5 border-line">
        <CardHeader className="py-3 px-4 border-b border-line bg-mint/20">
          <CardTitle className="text-sm font-semibold flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-ink">
              <Scale className="h-4 w-4 text-green" /> Gerador Normativo de Documentação (IA)
            </span>
            <Badge variant="green">LOM + RI</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          <form onSubmit={handleGenerate} className="space-y-3.5 text-xs">
            {initialSourceId && initialSourceType !== "manual" && (
              <div className="p-2.5 rounded border border-green/30 bg-mint/30 text-green flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 shrink-0" />
                <span>
                  Contexto conectado automaticamente ao registro de{" "}
                  <strong className="uppercase">{initialSourceType}</strong> do mandato.
                </span>
              </div>
            )}

            <div>
              <label className="font-semibold block mb-1 text-ink">
                1. Tópico, problema comunitário ou objetivo legislativo *
              </label>
              <Textarea
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                rows={4}
                placeholder="Ex.: Patrolamento da estrada vicinal e substituição de luminárias LED na zona rural, ou pedido de informações sobre cronograma de medicamentos..."
                required
              />
            </div>

            <div>
              <label className="font-semibold block mb-1 text-ink">
                2. Espécie da Proposição
              </label>
              <Select
                value={documentType}
                onChange={(e) => setDocumentType(e.target.value)}
                options={DOC_TYPE_OPTIONS}
              />
              <p className="text-[11px] text-muted mt-1">
                No modo automático, a IA verifica a iniciativa privativa e regras da Casa ativa.
              </p>
            </div>

            <div>
              <label className="font-semibold block mb-1 text-ink">
                3. Distrito / Bairro / Comunidade (opcional)
              </label>
              <Input
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                placeholder="Ex.: Sede Municipal, Distrito ou Comunidade Rural..."
              />
              {chamberDistricts.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {chamberDistricts.slice(0, 6).map((dist) => (
                    <button
                      key={dist}
                      type="button"
                      onClick={() => setDistrict(dist)}
                      className={`px-2 py-0.5 rounded-full text-[10px] border cursor-pointer transition ${
                        district === dist
                          ? "bg-green text-white border-green"
                          : "bg-paper text-muted border-line hover:text-ink"
                      }`}
                    >
                      {dist}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1 text-ink">
                  Órgão / Beneficiário (opcional)
                </label>
                <Input
                  value={beneficiary}
                  onChange={(e) => setBeneficiary(e.target.value)}
                  placeholder="Ex.: Sec. de Obras / Moradores"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1 text-ink">
                  Urgência / Prova (opcional)
                </label>
                <Input
                  value={urgencyNote}
                  onChange={(e) => setUrgencyNote(e.target.value)}
                  placeholder="Ex.: Risco escolar e transporte"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includePack}
                onChange={(e) => setIncludePack(e.target.checked)}
                className="rounded border-line accent-green"
              />
              <span className="text-[11px] text-ink">
                Incluir pacote coordenado (Ofício + Requerimento + Checklist de Protocolo)
              </span>
            </label>

            {genError && (
              <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{genError}</span>
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              disabled={generating || topic.trim().length < 5}
              className="w-full font-semibold"
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> Redigindo com LOM & Regimento...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 mr-1.5" /> Gerar Documentação Completa
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="xl:col-span-7 space-y-4">
        {!result ? (
          <Card className="border-line">
            <CardContent className="p-8 text-center space-y-3 text-xs">
              <BookOpen className="h-9 w-9 text-green mx-auto opacity-80" />
              <div className="font-semibold text-sm text-ink">
                Documentação Legislativa Completa pronta para Protocolo
              </div>
              <p className="text-muted max-w-lg mx-auto leading-relaxed">
                Informe qualquer tema do mandato à esquerda. A IA cruza a{" "}
                <strong>Lei Orgânica nº 1/1990 (até Emenda 22/2024)</strong>, o{" "}
                <strong>Regimento Interno nº 1/1990 (Res. 6/2022 e 2/2024)</strong> e os dados do
                seu gabinete para redigir Ementa, Texto Articulado/Dispositivo, Justificativa,
                Trâmite nas Comissões e Verificação Anti-Vício de Iniciativa.
              </p>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card className="border-line">
              <CardHeader className="py-3 px-4 border-b border-line flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="green">{result.document.documentTypeLabel}</Badge>
                    <Badge variant="blue">
                      {result.generationMode === "gemini_ai"
                        ? `IA ${result.model}`
                        : "Base Normativa LOM/RI"}
                    </Badge>
                    <Badge
                      variant={
                        result.confidencePanel.completenessPercent >= 80 ? "green" : "amber"
                      }
                    >
                      Completude {result.confidencePanel.completenessPercent}%
                    </Badge>
                  </div>
                  <CardTitle className="text-sm font-semibold text-ink">
                    {editableTitle || result.document.title}
                  </CardTitle>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={handleSaveToLegislative}
                    disabled={saving || !organizationId}
                  >
                    <Save className="h-3.5 w-3.5 mr-1" />
                    {saving ? "Salvando..." : "Salvar no Legislativo"}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={handlePrint}>
                    <Printer className="h-3.5 w-3.5 mr-1" /> Imprimir / PDF
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={handleCopy}>
                    <Copy className="h-3.5 w-3.5 mr-1" />
                    {copied ? "Copiado!" : "Copiar"}
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="p-4 space-y-4 text-xs">
                {result.aiFallbackReason && (
                  <div className="p-2.5 rounded border border-amber-300 bg-amber-50 text-amber-900">
                    <strong>Modo Contingência Normativa:</strong> {result.aiFallbackReason}. Minuta
                    estruturada a partir dos artigos indexados da LOM e Regimento Interno.
                  </div>
                )}

                {saveMessage && (
                  <div className="p-2.5 rounded border border-green/30 bg-mint/30 text-green flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle className="h-4 w-4 shrink-0" />
                      {saveMessage.text}
                    </span>
                    <Link href={saveMessage.href} className="font-bold underline shrink-0">
                      Abrir Gestão Legislativa →
                    </Link>
                  </div>
                )}
                {saveError && (
                  <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">
                    {saveError}
                  </div>
                )}

                {(result.redFlags.length > 0 || result.competencyAlerts.length > 0) && (
                  <div className="space-y-1.5">
                    {result.redFlags.map((flag, i) => (
                      <div
                        key={`rf-${i}`}
                        className="p-2.5 rounded border border-amber-300 bg-amber-50 text-amber-900 flex items-start gap-2"
                      >
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                        <div>
                          <div className="font-semibold">
                            Alerta de Revisão Jurídica ({flag.code}): {flag.title}
                          </div>
                          <div>{flag.description}</div>
                        </div>
                      </div>
                    ))}
                    {result.competencyAlerts.map((al, i) => (
                      <div
                        key={`ca-${i}`}
                        className={`p-2.5 rounded border ${
                          al.level === "warning"
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-blue-200 bg-blue-50 text-blue-900"
                        }`}
                      >
                        <strong>Checagem de Competência:</strong> {al.message}
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-semibold block mb-1">Número Sugerido</label>
                    <Input
                      value={editableNumber}
                      onChange={(e) => setEditableNumber(e.target.value)}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="font-semibold block mb-1">Título / Ementa Resumida</label>
                    <Input
                      value={editableTitle}
                      onChange={(e) => setEditableTitle(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <label className="font-semibold block mb-1">
                    Texto Oficial Completo (Editável antes do Protocolo)
                  </label>
                  <Textarea
                    value={editableFullText}
                    onChange={(e) => setEditableFullText(e.target.value)}
                    rows={16}
                    className="font-mono text-[11px] leading-relaxed"
                  />
                  <p className="text-[11px] text-muted mt-1">
                    {result.confidencePanel.disclaimer}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-line">
                  <div className="p-3 rounded bg-paper border border-line space-y-1">
                    <div className="font-semibold text-ink">Tramitação, Comissões e Quórum</div>
                    <div>
                      <strong>Comissões:</strong> {result.document.commissionRoute}
                    </div>
                    <div>
                      <strong>Quórum / Turnos:</strong> {result.document.quorumAndTurns}
                    </div>
                    <div>
                      <strong>Prazos:</strong> {result.document.proceduralDeadline}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-paper border border-line space-y-1">
                    <div className="font-semibold text-ink">Normas LOM/RI Fundamentadoras</div>
                    {result.normArticlesUsed.slice(0, 4).map((norm) => (
                      <div key={norm.articleRef} className="text-[11px]">
                        <strong className="text-green">{norm.articleRef}</strong> — {norm.chapterTitle}
                      </div>
                    ))}
                  </div>
                </div>

                {result.documentPack.length > 0 && (
                  <div className="p-3 rounded bg-paper border border-line space-y-1.5">
                    <div className="font-semibold text-ink">
                      Pacote Coordenado de Protocolo ({result.documentPack.length} itens)
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      {result.documentPack.map((item, idx) => (
                        <div key={idx} className="p-2 rounded bg-card border border-line">
                          <div className="font-semibold text-[11px] text-green uppercase">
                            {item.documentType.replace(/_/g, " ")}
                          </div>
                          <div className="font-medium text-ink">{item.title}</div>
                          <p className="text-[11px] text-muted mt-0.5 line-clamp-3">
                            {item.subject}
                          </p>
                          <p className="text-[10px] text-green mt-1">
                            Dest.: {item.recipient}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {result.document.tribunaTalkingPoints.length > 0 && (
                  <div className="p-3 rounded bg-mint/20 border border-green/20 space-y-1">
                    <div className="font-semibold text-green">
                      Roteiro Rápido para Defesa Oral (RI Art. 40)
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5 text-ink">
                      {result.document.tribunaTalkingPoints.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
