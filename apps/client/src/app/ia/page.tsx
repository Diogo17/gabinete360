"use client";

import React, { useState, useCallback, useEffect } from "react";
import Link from "next/link";
import { ClientShell } from "../../components/client-shell";
import { DocumentGeneratorPanel } from "../../components/ia/document-generator-panel";
import { TribunaSpeechPanel } from "../../components/ia/tribuna-speech-panel";
import { useOrganization } from "../../lib/tenant/context";
import { createDemandAction } from "../../lib/actions/demands";
import {
  upsertLegislativeItem,
  createTaskAction,
} from "../../lib/actions/cabinet-management";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  FilterChip,
  Input,
  Select,
  Textarea,
} from "@gabinete360/ui";
import {
  Sparkles,
  Bot,
  FileText,
  Copy,
  CheckCircle,
  AlertTriangle,
  Loader2,
  Share2,
  ClipboardList,
} from "lucide-react";

interface TriageResult {
  category: string;
  urgency: string;
  summary: string;
  suggestedResponse: string;
  suggestedAction: string;
}

interface CaptionResult {
  instagram?: string;
  comunicado?: string;
  twitter?: string;
  raw?: string;
}

type AnalysisStatus = "idle" | "loading" | "success" | "error";
type IaTab =
  | "document_generator"
  | "speech"
  | "triage"
  | "draft_legislative"
  | "caption"
  | "meeting";

export default function IAPage() {
  const { organization, parliamentaryProfile } = useOrganization();
  const [activeTab, setActiveTab] = useState<IaTab>("document_generator");
  const [initialGenTopic, setInitialGenTopic] = useState("");
  const [initialGenType, setInitialGenType] = useState("auto");
  const [initialSourceType, setInitialSourceType] = useState<
    "manual" | "demand" | "inspection" | "participation"
  >("manual");
  const [initialSourceId, setInitialSourceId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab") as IaTab | null;
    if (
      tabParam &&
      [
        "document_generator",
        "speech",
        "triage",
        "draft_legislative",
        "caption",
        "meeting",
      ].includes(tabParam)
    ) {
      setActiveTab(tabParam);
    }
    const topicParam = params.get("topic");
    if (topicParam) setInitialGenTopic(topicParam);
    const docTypeParam = params.get("documentType");
    if (docTypeParam) setInitialGenType(docTypeParam);
    const srcTypeParam = params.get("sourceType");
    if (
      srcTypeParam === "demand" ||
      srcTypeParam === "inspection" ||
      srcTypeParam === "participation"
    ) {
      setInitialSourceType(srcTypeParam);
    }
    const srcIdParam = params.get("sourceId");
    if (srcIdParam) setInitialSourceId(srcIdParam);
  }, []);

  // Triagem state
  const [demandText, setDemandText] = useState("");
  const [status, setStatus] = useState<AnalysisStatus>("idle");
  const [analysisResult, setAnalysisResult] = useState<TriageResult | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Minuta Legislativa state
  const [draftPrompt, setDraftPrompt] = useState("");
  const [draftContext, setDraftContext] = useState("");
  const [draftStatus, setDraftStatus] = useState<AnalysisStatus>("idle");
  const [draftText, setDraftText] = useState("");
  const [draftError, setDraftError] = useState("");

  // Legendas & Redes state
  const [captionTitle, setCaptionTitle] = useState("");
  const [captionDetails, setCaptionDetails] = useState("");
  const [captionCategory, setCaptionCategory] = useState("projeto_lei");
  const [captionTone, setCaptionTone] = useState("popular");
  const [captionStatus, setCaptionStatus] = useState<AnalysisStatus>("idle");
  const [captionResult, setCaptionResult] = useState<CaptionResult | null>(null);
  const [captionError, setCaptionError] = useState("");

  // Ata de Reunião state
  const [meetingTitle, setMeetingTitle] = useState("");
  const [meetingNotes, setMeetingNotes] = useState("");
  const [meetingStatus, setMeetingStatus] = useState<AnalysisStatus>("idle");
  const [meetingMinutes, setMeetingMinutes] = useState("");
  const [meetingError, setMeetingError] = useState("");
  const [savingEntity, setSavingEntity] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<{ text: string; href: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleSaveTriageAsDemand = async () => {
    if (!analysisResult) return;
    setSavingEntity("demand");
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const urgLower = analysisResult.urgency.toLowerCase();
      const priority = urgLower.includes("urg")
        ? "urgent"
        : urgLower.includes("alt")
          ? "high"
          : urgLower.includes("baix")
            ? "low"
            : "medium";
      const res = await createDemandAction({
        title: `${analysisResult.category} — ${analysisResult.summary.slice(0, 70)}`.slice(0, 180),
        description: `${demandText}\n\n[Resumo IA]: ${analysisResult.summary}\n[Sugestão de Ação]: ${analysisResult.suggestedAction}`,
        category_key: "outros",
        priority,
      });
      if (!res.success) {
        setSaveError(res.error || "Não foi possível salvar como atendimento.");
        return;
      }
      setSaveSuccess({
        text: `Atendimento ${res.data?.protocol || ""} salvo no módulo de Demandas.`,
        href: "/demandas",
      });
    } finally {
      setSavingEntity(null);
    }
  };

  const handleSaveDraftAsLegislative = async () => {
    if (!draftText.trim() || !organization?.id) return;
    setSavingEntity("legislative");
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const numCode = `IA-${String(Date.now()).slice(-4)}/${new Date().getFullYear()}`;
      const res = await upsertLegislativeItem(organization.id, {
        type: "indication",
        number: numCode,
        title: draftPrompt.trim().slice(0, 160),
        summary: draftContext.trim() || draftPrompt.trim().slice(0, 200),
        content: draftText,
        status: "draft",
        is_public: false,
      });
      if (!res.success) {
        setSaveError(res.error || "Não foi possível salvar a minuta legislativa.");
        return;
      }
      setSaveSuccess({
        text: `Rascunho ${numCode} salvo em Gestão Legislativa.`,
        href: "/legislativo",
      });
    } finally {
      setSavingEntity(null);
    }
  };

  const handleSaveMeetingAsTask = async () => {
    if (!meetingMinutes.trim() || !organization?.id) return;
    setSavingEntity("task");
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const res = await createTaskAction(organization.id, {
        title: `Encaminhamentos: ${meetingTitle.trim().slice(0, 120)}`,
        description: meetingMinutes.slice(0, 1800),
        priority: "medium",
      });
      if (!res.success) {
        setSaveError(res.error || "Não foi possível criar tarefa da ata.");
        return;
      }
      setSaveSuccess({
        text: "Encaminhamentos da ata salvos como Tarefa da Equipe.",
        href: "/tarefas",
      });
    } finally {
      setSavingEntity(null);
    }
  };

  const copyText = useCallback(async (text: string, key: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      document.body.removeChild(textArea);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2500);
  }, []);

  const handleAnalyze = useCallback(async () => {
    if (!demandText.trim()) return;
    setStatus("loading");
    setErrorMessage("");
    setCopiedKey(null);

    try {
      const res = await fetch("/api/ia/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(organization?.id ? { organizationId: organization.id } : {}),
          action: "triage",
          content: demandText,
        }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        if (data.structured && typeof data.result === "object") {
          setAnalysisResult({
            category: data.result.category || "Não classificado",
            urgency: data.result.urgency || "Não avaliado",
            summary: data.result.summary || "Sem resumo disponível.",
            suggestedResponse: data.result.suggestedResponse || "",
            suggestedAction: data.result.suggestedAction || "",
          });
        } else {
          setAnalysisResult({
            category: "Classificação Assistiva (Gemini)",
            urgency: "Analisado em tempo real",
            summary: typeof data.result === "string" ? data.result : JSON.stringify(data.result),
            suggestedResponse: "",
            suggestedAction: "Revisar e encaminhar ao assessor responsável.",
          });
        }
        setStatus("success");
      } else {
        setErrorMessage(data.error || "Não foi possível conectar à API Gemini.");
        setStatus("error");
        setAnalysisResult(null);
      }
    } catch {
      setErrorMessage("Falha de conexão com o servidor. Verifique sua rede e tente novamente.");
      setStatus("error");
      setAnalysisResult(null);
    }
  }, [demandText, organization?.id]);

  const handleGenerateDraft = useCallback(async () => {
    if (!draftPrompt.trim()) return;
    setDraftStatus("loading");
    setDraftError("");
    try {
      const res = await fetch("/api/ia/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(organization?.id ? { organizationId: organization.id } : {}),
          action: "draft_legislative",
          content: draftPrompt,
          context: draftContext || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setDraftError(data.error || "Falha ao gerar minuta legislativa.");
        setDraftStatus("error");
        return;
      }
      setDraftText(typeof data.result === "string" ? data.result : JSON.stringify(data.result, null, 2));
      setDraftStatus("success");
    } catch {
      setDraftError("Erro de conexão ao gerar minuta legislativa.");
      setDraftStatus("error");
    }
  }, [draftPrompt, draftContext, organization?.id]);

  const handleGenerateCaption = useCallback(async () => {
    if (!captionTitle.trim() || !captionDetails.trim()) return;
    setCaptionStatus("loading");
    setCaptionError("");
    try {
      const res = await fetch("/api/ia/caption", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(organization?.id ? { organizationId: organization.id } : {}),
          title: captionTitle,
          details: captionDetails,
          category: captionCategory,
          tone: captionTone,
          parliamentaryName:
            parliamentaryProfile?.legislator_name || organization?.name || undefined,
          municipality:
            parliamentaryProfile?.municipality || organization?.municipality || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.data) {
        setCaptionError(data.error || "Falha ao gerar legendas.");
        setCaptionStatus("error");
        return;
      }
      setCaptionResult(data.data as CaptionResult);
      setCaptionStatus("success");
    } catch {
      setCaptionError("Erro de conexão com o gerador de legendas.");
      setCaptionStatus("error");
    }
  }, [
    captionTitle,
    captionDetails,
    captionCategory,
    captionTone,
    organization?.id,
    organization?.name,
    organization?.municipality,
    parliamentaryProfile?.legislator_name,
    parliamentaryProfile?.municipality,
  ]);

  const handleGenerateMeeting = useCallback(async () => {
    if (!meetingTitle.trim() || meetingNotes.trim().length < 10) return;
    setMeetingStatus("loading");
    setMeetingError("");
    try {
      const res = await fetch("/api/ia/meeting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(organization?.id ? { organizationId: organization.id } : {}),
          title: meetingTitle,
          notes: meetingNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setMeetingError(data.error || "Falha ao gerar ata preliminar.");
        setMeetingStatus("error");
        return;
      }
      setMeetingMinutes(String(data.draftMinutes || ""));
      setMeetingStatus("success");
    } catch {
      setMeetingError("Erro de conexão ao gerar ata de reunião.");
      setMeetingStatus("error");
    }
  }, [meetingTitle, meetingNotes, organization?.id]);

  const getUrgencyClass = (urgency: string) => {
    const normalized = urgency.toLowerCase();
    if (normalized.includes("urgente") || normalized.includes("alta")) {
      return "text-red-700";
    }
    if (normalized.includes("normal") || normalized.includes("média") || normalized.includes("media")) {
      return "text-amber-700";
    }
    if (normalized.includes("baixa")) {
      return "text-green";
    }
    return "text-ink";
  };

  const statusBadge = () => {
    switch (status) {
      case "idle":
        return <Badge variant="neutral">Aguardando Análise</Badge>;
      case "loading":
        return <Badge variant="blue">Processando...</Badge>;
      case "success":
        return <Badge variant="green">Triagem Concluída</Badge>;
      case "error":
        return <Badge variant="red">Erro na Análise</Badge>;
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Inteligência Artificial Assistiva", current: true },
      ]}
      topbarActions={
        <div className="flex items-center gap-1.5 text-xs text-green font-semibold bg-mint/50 px-2.5 py-1 rounded">
          <Sparkles className="h-4 w-4" /> Motor IA Ativo
        </div>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-start justify-between">
          <div className="flex items-start gap-2">
            <Sparkles className="h-4 w-4 mt-0.5 shrink-0" />
            <div>
              <strong>IA Assistiva Parlamentar (by DM IA Studio)</strong> — Auxílio na triagem de mensagens,
              minutas oficiais, comunicação multicanal e atas de reunião.
              <span className="block text-[11px] text-green-900 mt-0.5 font-medium">
                * Diretriz de Segurança: A IA não toma decisões finais, não arquiva demandas nem envia mensagens sem supervisão da equipe.
              </span>
            </div>
          </div>
          <Badge variant="green">Assistente Ativo</Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <FilterChip
            label="Documentação Completa (IA)"
            active={activeTab === "document_generator"}
            onClick={() => setActiveTab("document_generator")}
          />
          <FilterChip
            label="Discurso de Tribuna (RI Art. 40)"
            active={activeTab === "speech"}
            onClick={() => setActiveTab("speech")}
          />
          <FilterChip
            label="Triagem de Demanda"
            active={activeTab === "triage"}
            onClick={() => setActiveTab("triage")}
          />
          <FilterChip
            label="Minuta Legislativa"
            active={activeTab === "draft_legislative"}
            onClick={() => setActiveTab("draft_legislative")}
          />
          <FilterChip
            label="Legendas & Redes"
            active={activeTab === "caption"}
            onClick={() => setActiveTab("caption")}
          />
          <FilterChip
            label="Ata de Reunião"
            active={activeTab === "meeting"}
            onClick={() => setActiveTab("meeting")}
          />
        </div>

        {activeTab === "document_generator" && (
          <DocumentGeneratorPanel
            organizationId={organization?.id}
            initialTopic={initialGenTopic}
            initialDocumentType={initialGenType}
            initialSourceType={initialSourceType}
            initialSourceId={initialSourceId}
          />
        )}

        {activeTab === "speech" && (
          <TribunaSpeechPanel organizationId={organization?.id} />
        )}

        {activeTab === "triage" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader className="py-3 px-4 border-b border-line flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <FileText className="h-4 w-4 text-green" /> Triagem de Mensagem ou Demanda
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-4 text-xs">
                <div>
                  <label className="font-semibold block mb-1">
                    Cole aqui o relato do munícipe ou mensagem recebida:
                  </label>
                  <Textarea
                    value={demandText}
                    onChange={(e) => setDemandText(e.target.value)}
                    rows={5}
                    placeholder="Cole mensagem recebida por telefone, e-mail ou atendimento de balcão..."
                  />
                </div>

                <Button
                  variant="primary"
                  className="w-full"
                  onClick={handleAnalyze}
                  disabled={status === "loading" || !demandText.trim()}
                >
                  {status === "loading" ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                      Processando com IA...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4 mr-1.5" />
                      Executar Análise e Triagem Inteligente
                    </>
                  )}
                </Button>
              </CardContent>
            </Card>

            <Card className="border-green/30 bg-white">
              <CardHeader className="py-3 px-4 border-b border-line bg-mint/20 flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-semibold flex items-center gap-2 text-green">
                  <Bot className="h-4 w-4" /> Diagnóstico da IA
                </CardTitle>
                {statusBadge()}
              </CardHeader>
              <CardContent className="p-4 space-y-3.5 text-xs">
                {status === "idle" && (
                  <div className="flex flex-col items-center justify-center py-8 text-muted text-center space-y-2">
                    <Bot className="h-8 w-8 opacity-40" />
                    <p className="text-sm">Aguardando análise</p>
                    <p className="text-[11px]">Cole uma mensagem à esquerda e clique em &quot;Executar Análise&quot;</p>
                  </div>
                )}

                {status === "loading" && (
                  <div className="flex flex-col items-center justify-center py-8 text-muted text-center space-y-2">
                    <Loader2 className="h-8 w-8 animate-spin opacity-60" />
                    <p className="text-sm">Analisando com Inteligência Artificial...</p>
                    <p className="text-[11px]">Classificando categoria, criticidade e gerando minuta de resposta</p>
                  </div>
                )}

                {status === "error" && (
                  <div className="flex flex-col items-center justify-center py-6 text-center space-y-2">
                    <AlertTriangle className="h-8 w-8 text-red-500 opacity-70" />
                    <p className="text-sm font-semibold text-red-700">Erro na análise</p>
                    <p className="text-[11px] text-muted max-w-xs">{errorMessage}</p>
                    <Button variant="secondary" size="sm" className="mt-2 text-[11px]" onClick={handleAnalyze}>
                      Tentar novamente
                    </Button>
                  </div>
                )}

                {status === "success" && analysisResult && (
                  <>
                    <div className="p-2.5 bg-paper rounded border border-line space-y-1">
                      <div className="text-[11px] text-muted font-medium">Categoria Sugerida:</div>
                      <div className="font-semibold text-ink">{analysisResult.category}</div>
                    </div>

                    <div className="p-2.5 bg-paper rounded border border-line space-y-1">
                      <div className="text-[11px] text-muted font-medium">Grau de Criticidade:</div>
                      <div className={`font-semibold ${getUrgencyClass(analysisResult.urgency)}`}>
                        {analysisResult.urgency}
                      </div>
                    </div>

                    <div className="p-2.5 bg-paper rounded border border-line space-y-1">
                      <div className="text-[11px] text-muted font-medium">Resumo Executivo para a Equipe:</div>
                      <div className="text-ink leading-relaxed">{analysisResult.summary}</div>
                    </div>

                    {analysisResult.suggestedAction && (
                      <div className="p-2.5 bg-amber-50 rounded border border-amber-200 space-y-1">
                        <div className="text-[11px] text-amber-800 font-semibold">Ação Recomendada:</div>
                        <div className="text-ink leading-relaxed">{analysisResult.suggestedAction}</div>
                      </div>
                    )}

                    {analysisResult.suggestedResponse && (
                      <div className="p-2.5 bg-mint/30 rounded border border-green/20 space-y-1">
                        <div className="text-[11px] text-green font-semibold flex items-center justify-between">
                          <span>Minuta de Resposta ao Munícipe:</span>
                          <span className="text-[10px] text-muted font-normal">Supervisão humana necessária</span>
                        </div>
                        <p className="text-ink leading-relaxed italic text-[11px]">
                          &quot;{analysisResult.suggestedResponse}&quot;
                        </p>
                        <div className="pt-2 flex flex-wrap justify-end gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            className="text-[11px]"
                            disabled={savingEntity === "demand"}
                            onClick={handleSaveTriageAsDemand}
                          >
                            {savingEntity === "demand" ? "Salvando..." : "Salvar como Demanda"}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="text-[11px]"
                            onClick={() => copyText(analysisResult.suggestedResponse, "triage")}
                          >
                            {copiedKey === "triage" ? (
                              <>
                                <CheckCircle className="h-3 w-3 mr-1 text-green" /> Copiado!
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3 mr-1" /> Copiar Resposta
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    )}
                    {!analysisResult.suggestedResponse && (
                      <div className="pt-2 flex justify-end">
                        <Button
                          variant="primary"
                          size="sm"
                          className="text-[11px]"
                          disabled={savingEntity === "demand"}
                          onClick={handleSaveTriageAsDemand}
                        >
                          {savingEntity === "demand" ? "Salvando..." : "Salvar como Demanda"}
                        </Button>
                      </div>
                    )}
                    {saveSuccess && (
                      <div className="p-2.5 rounded border border-green/30 bg-mint/30 text-[11px] text-green flex items-center justify-between gap-2">
                        <span>{saveSuccess.text}</span>
                        <Link href={saveSuccess.href} className="font-bold underline shrink-0">
                          Abrir →
                        </Link>
                      </div>
                    )}
                    {saveError && (
                      <div className="p-2.5 rounded border border-red/30 bg-red/5 text-[11px] text-red">
                        {saveError}
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {activeTab === "draft_legislative" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader className="py-3 px-4 border-b border-line">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <FileText className="h-4 w-4 text-green" /> Gerador Assistivo de Indicação / Ofício
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-4 text-xs">
                <div>
                  <label className="font-semibold block mb-1">Objeto / Providência Solicitada *</label>
                  <Textarea
                    value={draftPrompt}
                    onChange={(e) => setDraftPrompt(e.target.value)}
                    rows={4}
                    placeholder="Ex.: Solicitar ao Executivo a instalação de iluminação LED e redutores de velocidade na Rua..."
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Contexto Local / Justificativa Adicional</label>
                  <Textarea
                    value={draftContext}
                    onChange={(e) => setDraftContext(e.target.value)}
                    rows={3}
                    placeholder="Bairro, demandas vinculadas, histórico de solicitações ou órgão destinatário..."
                  />
                </div>
                <Button
                  variant="primary"
                  className="w-full"
                  onClick={handleGenerateDraft}
                  disabled={draftStatus === "loading" || !draftPrompt.trim()}
                >
                  {draftStatus === "loading" ? "Redigindo Minuta..." : "Gerar Minuta Formal"}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="py-3 px-4 border-b border-line flex-row items-center justify-between">
                <CardTitle className="text-sm font-semibold text-green">Minuta Gerada para Revisão</CardTitle>
                {draftStatus === "success" && draftText && (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={savingEntity === "legislative" || !organization?.id}
                      onClick={handleSaveDraftAsLegislative}
                    >
                      {savingEntity === "legislative" ? "Salvando..." : "Salvar em Legislativo"}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => copyText(draftText, "draft")}>
                      {copiedKey === "draft" ? "Copiado!" : "Copiar Texto"}
                    </Button>
                  </div>
                )}
              </CardHeader>
              <CardContent className="p-4 text-xs space-y-3">
                {saveSuccess && (
                  <div className="p-2.5 rounded border border-green/30 bg-mint/30 text-[11px] text-green flex items-center justify-between gap-2">
                    <span>{saveSuccess.text}</span>
                    <Link href={saveSuccess.href} className="font-bold underline shrink-0">
                      Abrir →
                    </Link>
                  </div>
                )}
                {saveError && (
                  <div className="p-2.5 rounded border border-red/30 bg-red/5 text-[11px] text-red">
                    {saveError}
                  </div>
                )}
                {draftStatus === "error" ? (
                  <div className="p-3 rounded border border-red-200 bg-red-50 text-red-700">{draftError}</div>
                ) : draftStatus === "loading" ? (
                  <p className="text-muted py-6 text-center">Estruturando texto oficial com IA...</p>
                ) : draftText ? (
                  <pre className="whitespace-pre-wrap font-sans text-xs text-ink leading-relaxed">{draftText}</pre>
                ) : (
                  <p className="text-muted py-6 text-center">Preencha os parâmetros à esquerda para gerar a minuta preliminar.</p>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {activeTab === "caption" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader className="py-3 px-4 border-b border-line">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Share2 className="h-4 w-4 text-green" /> Legendas de Prestação de Contas
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-3 text-xs">
                <div>
                  <label className="font-semibold block mb-1">Título da Ação *</label>
                  <Input
                    value={captionTitle}
                    onChange={(e) => setCaptionTitle(e.target.value)}
                    placeholder="Ex.: Vistoria nas obras da UBS Central"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold block mb-1">Categoria</label>
                    <Select
                      value={captionCategory}
                      onChange={(e) => setCaptionCategory(e.target.value)}
                      options={[
                        { value: "projeto_lei", label: "Projeto de Lei" },
                        { value: "indicacao", label: "Indicação / Requerimento" },
                        { value: "fiscalizacao", label: "Fiscalização" },
                        { value: "agenda", label: "Agenda / Audiência" },
                        { value: "comunidade", label: "Ação Comunitária" },
                        { value: "conquista", label: "Conquista / Entrega" },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">Tom de Comunicação</label>
                    <Select
                      value={captionTone}
                      onChange={(e) => setCaptionTone(e.target.value)}
                      options={[
                        { value: "popular", label: "Popular / Acessível" },
                        { value: "oficial", label: "Oficial / Institucional" },
                        { value: "urgente", label: "Cobrança / Firme" },
                        { value: "comemorativo", label: "Comemorativo" },
                      ]}
                    />
                  </div>
                </div>
                <div>
                  <label className="font-semibold block mb-1">Detalhes da Entrega ou Ação *</label>
                  <Textarea
                    value={captionDetails}
                    onChange={(e) => setCaptionDetails(e.target.value)}
                    rows={4}
                    placeholder="O que foi feito, bairro beneficiado e próximos encaminhamentos..."
                  />
                </div>
                <Button
                  variant="primary"
                  className="w-full"
                  onClick={handleGenerateCaption}
                  disabled={captionStatus === "loading" || !captionTitle.trim() || !captionDetails.trim()}
                >
                  {captionStatus === "loading" ? "Gerando Legendas..." : "Gerar Versões Multicanal"}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="py-3 px-4 border-b border-line">
                <CardTitle className="text-sm font-semibold text-green">Sugestões por Canal</CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-3 text-xs">
                {captionStatus === "error" ? (
                  <div className="p-3 rounded border border-red-200 bg-red-50 text-red-700">{captionError}</div>
                ) : captionStatus === "loading" ? (
                  <p className="text-muted py-6 text-center">Redigindo versões para Instagram, Comunicado Direto e X...</p>
                ) : captionResult ? (
                  <>
                    {(
                      [
                        { key: "instagram", label: "Instagram / Facebook", text: captionResult.instagram },
                        { key: "comunicado", label: "Comunicado Direto ao Cidadão", text: captionResult.comunicado },
                        { key: "twitter", label: "X / Chamada Curta", text: captionResult.twitter },
                      ] as const
                    )
                      .filter((item) => Boolean(item.text))
                      .map((item) => (
                        <div key={item.key} className="p-3 rounded border border-line bg-paper space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-ink">{item.label}</span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => copyText(item.text || "", item.key)}
                            >
                              {copiedKey === item.key ? "Copiado!" : "Copiar"}
                            </Button>
                          </div>
                          <p className="whitespace-pre-line text-muted leading-relaxed">{item.text}</p>
                        </div>
                      ))}
                    {captionResult.raw && (
                      <pre className="whitespace-pre-wrap text-ink">{captionResult.raw}</pre>
                    )}
                  </>
                ) : (
                  <p className="text-muted py-6 text-center">Informe título e detalhes da ação à esquerda para gerar legendas.</p>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {activeTab === "meeting" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader className="py-3 px-4 border-b border-line">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-green" /> Notas de Reunião / Audiência
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-3 text-xs">
                <div>
                  <label className="font-semibold block mb-1">Título da Reunião *</label>
                  <Input
                    value={meetingTitle}
                    onChange={(e) => setMeetingTitle(e.target.value)}
                    placeholder="Ex.: Reunião com lideranças do Bairro São Lucas"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Anotações Brutas (mín. 10 caracteres) *</label>
                  <Textarea
                    value={meetingNotes}
                    onChange={(e) => setMeetingNotes(e.target.value)}
                    rows={6}
                    placeholder="Tópicos discutidos, encaminhamentos combinados, responsáveis e prazos..."
                  />
                </div>
                <Button
                  variant="primary"
                  className="w-full"
                  onClick={handleGenerateMeeting}
                  disabled={meetingStatus === "loading" || !meetingTitle.trim() || meetingNotes.trim().length < 10}
                >
                  {meetingStatus === "loading" ? "Gerando Ata..." : "Estruturar Ata Preliminar"}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="py-3 px-4 border-b border-line flex-row items-center justify-between">
                <CardTitle className="text-sm font-semibold text-green">Ata Estruturada (Revisão Humana)</CardTitle>
                {meetingStatus === "success" && meetingMinutes && (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={savingEntity === "task" || !organization?.id}
                      onClick={handleSaveMeetingAsTask}
                    >
                      {savingEntity === "task" ? "Salvando..." : "Criar Tarefa"}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => copyText(meetingMinutes, "meeting")}>
                      {copiedKey === "meeting" ? "Copiado!" : "Copiar Ata"}
                    </Button>
                  </div>
                )}
              </CardHeader>
              <CardContent className="p-4 text-xs space-y-3">
                {saveSuccess && (
                  <div className="p-2.5 rounded border border-green/30 bg-mint/30 text-[11px] text-green flex items-center justify-between gap-2">
                    <span>{saveSuccess.text}</span>
                    <Link href={saveSuccess.href} className="font-bold underline shrink-0">
                      Abrir →
                    </Link>
                  </div>
                )}
                {saveError && (
                  <div className="p-2.5 rounded border border-red/30 bg-red/5 text-[11px] text-red">
                    {saveError}
                  </div>
                )}
                {meetingStatus === "error" ? (
                  <div className="p-3 rounded border border-red-200 bg-red-50 text-red-700">{meetingError}</div>
                ) : meetingStatus === "loading" ? (
                  <p className="text-muted py-6 text-center">Organizando resumo, decisões e responsáveis...</p>
                ) : meetingMinutes ? (
                  <pre className="whitespace-pre-wrap font-sans text-xs text-ink leading-relaxed">{meetingMinutes}</pre>
                ) : (
                  <p className="text-muted py-6 text-center">Cole as anotações da reunião à esquerda para gerar a ata preliminar.</p>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </ClientShell>
  );
}
