"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import {
  commitPdfIngestionAction,
  deletePdfIngestionAction,
} from "../../../lib/actions/pdf-ingestion";
import type { DbLegislativeType } from "../../../lib/actions/cabinet-management";
import {
  DOCUMENT_MATRIX,
  QUORUM_LABELS,
  getDocumentMatrixSpec,
} from "../../../lib/legislative/document-matrix";
import type {
  DocumentIngestionRecord,
  LegislativeStatus,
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
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  FileUp,
  Layers,
  Scale,
  Sparkles,
  Trash2,
} from "lucide-react";

interface EnrichedIngestion extends DocumentIngestionRecord {
  signedUrl?: string | null;
}

export default function ImportarPdfPage() {
  const { organization, profile, parliamentaryProfile } = useOrganization();
  const [ingestions, setIngestions] = useState<EnrichedIngestion[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selected, setSelected] = useState<EnrichedIngestion | null>(null);

  // Upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [hintType, setHintType] = useState<string>("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  // Commit form state
  const [formType, setFormType] = useState<DbLegislativeType>("bill_ordinary");
  const [formNumber, setFormNumber] = useState("");
  const [formYear, setFormYear] = useState(new Date().getFullYear());
  const [formTitle, setFormTitle] = useState("");
  const [formSummary, setFormSummary] = useState("");
  const [formAuthorship, setFormAuthorship] = useState("");
  const [formContent, setFormContent] = useState("");
  const [formStatus, setFormStatus] = useState<LegislativeStatus>("protocol_submitted");
  const [formProtocolNumber, setFormProtocolNumber] = useState("");
  const [formDispatch, setFormDispatch] = useState("");
  const [formIsPublic, setFormIsPublic] = useState(false);
  const [formIsFeatured, setFormIsFeatured] = useState(false);
  const [checklistStates, setChecklistStates] = useState<
    Array<{ label: string; legalBasis?: string; isRequired?: boolean; isSatisfied: boolean }>
  >([]);

  const [committing, setCommitting] = useState(false);
  const [commitSuccess, setCommitSuccess] = useState<string | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EnrichedIngestion | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleting, setDeleting] = useState(false);

  const populateFormFromIngestion = useCallback(
    (ing: EnrichedIngestion) => {
      const p = ing.extracted_payload || {};
      const detType = (ing.detected_type || "bill_ordinary") as DbLegislativeType;
      const spec = getDocumentMatrixSpec(detType);
      setFormType(detType);
      setFormNumber(p.number || `${spec.shortTag}-001/${p.year || new Date().getFullYear()}`);
      setFormYear(p.year || new Date().getFullYear());
      setFormTitle(p.title || ing.file_name.replace(/\.[^.]+$/, ""));
      setFormSummary(p.ementa || p.summary || ing.ai_summary || "");
      setFormAuthorship(
        p.authorship ||
          parliamentaryProfile?.legislator_name ||
          profile?.display_name ||
          organization?.name ||
          ""
      );
      setFormContent(p.content || p.executive_summary || "");
      setFormStatus("protocol_submitted");
      setFormProtocolNumber("");
      setFormDispatch(p.suggested_dispatch || "");
      setFormIsPublic(false);
      setFormIsFeatured(false);
      setChecklistStates(
        (p.missing_attachments || []).map((m) => ({
          label: m.label,
          legalBasis: m.legal_basis,
          isRequired: m.is_required ?? true,
          isSatisfied: false,
        }))
      );
      setCommitError(null);
      setCommitSuccess(null);
    },
    [organization?.name, parliamentaryProfile?.legislator_name, profile?.display_name]
  );

  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedIdRef.current = selected?.id ?? null;
  }, [selected]);

  const loadIngestions = useCallback(async () => {
    if (!organization?.id) return;
    setLoadingList(true);
    try {
      const res = await fetch(
        `/api/documents/ingest-pdf?organizationId=${encodeURIComponent(organization.id)}`
      );
      const json = await res.json().catch(() => null);
      if (res.ok && json?.items) {
        const rows = (json.items as Array<EnrichedIngestion & { deleted_at?: string | null }>).filter(
          (r) => !r.deleted_at
        );
        setIngestions(rows);
        const first = rows[0];
        if (first && !selectedIdRef.current) {
          setSelected(first);
          populateFormFromIngestion(first);
        }
      }
    } finally {
      setLoadingList(false);
    }
  }, [organization?.id, populateFormFromIngestion]);

  useEffect(() => {
    void loadIngestions();
  }, [loadIngestions]);

  const handleUploadAndAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !selectedFile) return;
    setUploading(true);
    setUploadError(null);
    setDuplicateWarning(null);
    setCommitSuccess(null);

    try {
      const fd = new FormData();
      fd.append("file", selectedFile);
      fd.append("organizationId", organization.id);
      if (hintType) fd.append("hintType", hintType);

      const res = await fetch("/api/documents/ingest-pdf", {
        method: "POST",
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ingestion) {
        setUploadError(json?.error || "Não foi possível processar o PDF enviado.");
        return;
      }

      const enriched: EnrichedIngestion = {
        ...(json.ingestion as DocumentIngestionRecord),
        signedUrl: json.signedUrl ?? null,
      };
      if (json.duplicateWarning) {
        setDuplicateWarning(json.duplicateWarning);
      }
      setSelected(enriched);
      populateFormFromIngestion(enriched);
      setSelectedFile(null);
      setIngestions((prev) => [enriched, ...prev.filter((r) => r.id !== enriched.id)]);
    } catch {
      setUploadError("Falha de rede ao enviar o PDF.");
    } finally {
      setUploading(false);
    }
  };

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !selected) return;
    setCommitting(true);
    setCommitError(null);
    setCommitSuccess(null);

    try {
      const res = await commitPdfIngestionAction(organization.id, selected.id, {
        type: formType,
        number: formNumber,
        year: Number(formYear) || new Date().getFullYear(),
        title: formTitle,
        summary: formSummary,
        content: formContent,
        authorship: formAuthorship,
        status: formStatus,
        isPublic: formIsPublic,
        isFeatured: formIsFeatured,
        protocolNumber: formProtocolNumber,
        dispatchNotes: formDispatch,
        extraChecklists: checklistStates,
      });

      if (!res.success) {
        setCommitError(res.error || "Falha ao estruturar documento no sistema.");
        return;
      }

      setCommitSuccess(
        `Documento "${formNumber}" estruturado e gravado com sucesso na Gestão Legislativa${
          res.protocolCreated ? " + Protocolo registrado" : ""
        }!`
      );
      setIngestions((prev) =>
        prev.map((row) =>
          row.id === selected.id
            ? {
                ...row,
                status: "committed",
                legislative_item_id: res.legislativeItemId || row.legislative_item_id,
              }
            : row
        )
      );
      setSelected((prev) =>
        prev
          ? {
              ...prev,
              status: "committed",
              legislative_item_id: res.legislativeItemId || prev.legislative_item_id,
            }
          : prev
      );
    } finally {
      setCommitting(false);
    }
  };

  const handleConfirmDeleteIngestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !deleteTarget) return;
    setDeleting(true);
    setUploadError(null);
    try {
      const res = await deletePdfIngestionAction(organization.id, deleteTarget.id, deleteReason);
      if (!res.success) {
        setUploadError(res.error || "Não foi possível remover a ingestão.");
        return;
      }
      setIngestions((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      if (selected?.id === deleteTarget.id) {
        setSelected(null);
      }
      setDeleteTarget(null);
      setDeleteReason("");
    } finally {
      setDeleting(false);
    }
  };

  const currentSpec = getDocumentMatrixSpec(formType);

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Gestão Legislativa", href: "/legislativo" },
        { label: "Importar PDF com IA", current: true },
      ]}
      topbarActions={
        <Link href="/legislativo">
          <Button variant="outline" size="sm">
            Voltar para Proposituras
          </Button>
        </Link>
      }
    >
      <div className="space-y-6">
        <NoticeBanner variant="institutional">
          <strong>Ingestão Inteligente de PDF (Storage Privado + Gemini Multimodal + Matriz LOM/RI):</strong>{" "}
          Suba qualquer PDF (Projeto de Lei, Alteração de Lei, Concessão, Criação de Cargo/Comissão, Requerimento, Moção, Portaria, Contrato ou Ofício — inclusive escaneado). O sistema arquiva no cofre privado, gera <strong>resumo executivo automático</strong>, confere semelhança regimental (<code>RI Art. 156</code>) e preenche toda a estrutura pronta para protocolar.
        </NoticeBanner>

        {/* Card de Upload */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <FileUp className="h-4 w-4 text-green" /> Enviar Novo PDF para Resumo & Estruturação
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleUploadAndAnalyze} className="space-y-4">
              {uploadError && (
                <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">
                  {uploadError}
                </div>
              )}
              {duplicateWarning && (
                <div className="p-3 rounded-lg border border-gold/40 bg-tag-amberBg text-xs text-tag-amberText">
                  {duplicateWarning}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-end">
                <div className="lg:col-span-2">
                  <label className="text-xs font-semibold block mb-1.5 text-ink">
                    Arquivo PDF ou Imagem Digitalizada (até 50 MB) *
                  </label>
                  <label className="flex flex-col sm:flex-row items-center justify-between gap-3 rounded-xl border-2 border-dashed border-green/40 bg-mint/15 hover:bg-mint/25 p-4 cursor-pointer transition-colors">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-10 w-10 rounded-lg bg-green/15 text-green flex items-center justify-center shrink-0">
                        <FileText className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-ink truncate">
                          {selectedFile ? selectedFile.name : "Clique ou selecione o arquivo PDF aqui"}
                        </div>
                        <div className="text-[11px] text-muted">
                          {selectedFile
                            ? `${(selectedFile.size / 1024).toFixed(1)} KB · ${selectedFile.type || "application/pdf"}`
                            : "Leitura nativa inclusive para documentos escaneados"}
                        </div>
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-md border border-green/40 bg-card text-xs font-semibold text-green shrink-0">
                      Escolher PDF
                    </span>
                    <input
                      type="file"
                      accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        setSelectedFile(f);
                        setUploadError(null);
                      }}
                    />
                  </label>
                </div>

                <div className="space-y-3">
                  <Select
                    label="Dica de Tipo (opcional)"
                    value={hintType}
                    onChange={(e) => setHintType(e.target.value)}
                  >
                    <option value="">Detecção automática (IA)</option>
                    {DOCUMENT_MATRIX.map((spec) => (
                      <option key={spec.type} value={spec.type}>
                        [{spec.shortTag}] {spec.label}
                      </option>
                    ))}
                  </Select>
                  <Button
                    type="submit"
                    variant="primary"
                    className="w-full"
                    disabled={!selectedFile || uploading}
                  >
                    <Sparkles className="h-4 w-4 mr-1.5" />
                    {uploading ? "Analisando PDF e gerando resumo..." : "Subir PDF e Gerar Estrutura"}
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Área Lado a Lado de Conferência */}
        {selected && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Esquerda: Resumo IA + Alertas + PDF Preview */}
            <div className="xl:col-span-5 space-y-4">
              <Card className="border-green/30">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-sm flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-green" /> Resumo Automático & Diagnóstico LOM/RI
                    </CardTitle>
                    <Badge variant={selected.status === "committed" ? "green" : "blue"}>
                      {selected.status === "committed" ? "Estruturado" : "Em Conferência"}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-muted truncate">
                    Arquivo: <strong>{selected.file_name}</strong>{" "}
                    {selected.ai_model ? `· Modelo: ${selected.ai_model}` : ""}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="rounded-lg bg-mint/20 border border-green/25 p-3 space-y-2">
                    <div className="font-bold text-ink">Resumo Executivo</div>
                    <p className="text-ink/90 whitespace-pre-line leading-relaxed">
                      {selected.extracted_payload?.executive_summary ||
                        selected.ai_summary ||
                        "Sem resumo disponível."}
                    </p>
                    {selected.extracted_payload?.impact_bullets &&
                      selected.extracted_payload.impact_bullets.length > 0 && (
                        <ul className="list-disc pl-4 space-y-1 text-[11px] text-ink/85 pt-1">
                          {selected.extracted_payload.impact_bullets.map((b, i) => (
                            <li key={i}>{b}</li>
                          ))}
                        </ul>
                      )}
                  </div>

                  {selected.similarity_matches && selected.similarity_matches.length > 0 && (
                    <div className="rounded-lg border border-gold/40 bg-tag-amberBg p-3 space-y-1.5">
                      <div className="font-bold text-tag-amberText flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5" /> Matérias Semelhantes no Sistema (RI Art. 156)
                      </div>
                      <ul className="space-y-1 text-[11px] text-ink">
                        {selected.similarity_matches.map((m) => (
                          <li key={m.id}>
                            <strong className="font-mono">{m.number}</strong> — {m.title} ({m.status})
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {selected.extracted_payload?.competency_alerts &&
                    selected.extracted_payload.competency_alerts.length > 0 && (
                      <div className="rounded-lg border border-red/25 bg-red/5 p-3 space-y-1">
                        <div className="font-bold text-red flex items-center gap-1.5">
                          <Scale className="h-3.5 w-3.5" /> Alertas de Competência & Técnica
                        </div>
                        <ul className="list-disc pl-4 space-y-1 text-[11px] text-ink/90">
                          {selected.extracted_payload.competency_alerts.map((a, i) => (
                            <li key={i}>{a}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                  {selected.extracted_payload?.recommended_commissions &&
                    selected.extracted_payload.recommended_commissions.length > 0 && (
                      <div className="text-[11px] text-muted">
                        <strong className="text-ink">Comissões sugeridas:</strong>{" "}
                        {selected.extracted_payload.recommended_commissions.join(" · ")}
                      </div>
                    )}

                  {selected.extracted_payload?.referenced_laws &&
                    selected.extracted_payload.referenced_laws.length > 0 && (
                      <div className="text-[11px] text-muted">
                        <strong className="text-ink">Dispositivos / Leis citadas:</strong>{" "}
                        {selected.extracted_payload.referenced_laws.join(", ")}
                      </div>
                    )}

                  <div className="text-[10px] font-mono text-muted break-all pt-1 border-t border-line">
                    SHA-256: {selected.file_sha256}
                  </div>
                </CardContent>
              </Card>

              {selected && (
                <Card>
                  <CardHeader className="py-3 flex flex-row items-center justify-between">
                    <CardTitle className="text-xs">PDF Original (Cofre Privado)</CardTitle>
                    <a
                      href={`/api/documents/ingest-pdf/${selected.id}/preview`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-green font-semibold inline-flex items-center gap-1 hover:underline"
                    >
                      Abrir em Nova Aba <ExternalLink className="h-3 w-3" />
                    </a>
                  </CardHeader>
                  <CardContent className="p-2">
                    {selected.mime_type === "application/pdf" ? (
                      <iframe
                        src={`/api/documents/ingest-pdf/${selected.id}/preview`}
                        title={selected.file_name}
                        className="w-full h-[460px] rounded border border-line bg-white"
                      />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/documents/ingest-pdf/${selected.id}/preview`}
                        alt={selected.file_name}
                        className="w-full max-h-[460px] object-contain rounded border border-line"
                      />
                    )}
                  </CardContent>
                </Card>
              )}
            </div>

            {/* Direita: Formulário Auto-preenchido */}
            <Card className="xl:col-span-7">
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Layers className="h-4 w-4 text-green" /> Estrutura Extraída do PDF (Pronta para Gravar)
                </CardTitle>
                <div className="rounded-lg border border-line bg-paper/50 p-2.5 text-[11px] space-y-0.5">
                  <div className="font-semibold text-ink">
                    {currentSpec.familyLabel} · {currentSpec.turns} turno(s) · Quórum:{" "}
                    {QUORUM_LABELS[currentSpec.quorum]} · Prazo Comissão: {currentSpec.commissionDeadlineDays}d
                  </div>
                  <div className="text-muted">Base: {currentSpec.legalBasis}</div>
                </div>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCommit} className="space-y-4 text-xs">
                  {commitError && (
                    <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">
                      {commitError}
                    </div>
                  )}
                  {commitSuccess && (
                    <div className="p-3 rounded-lg border border-green/30 bg-mint/40 text-green font-semibold flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        {commitSuccess}
                      </span>
                      <Link href="/legislativo" className="underline shrink-0">
                        Ver em Proposituras
                      </Link>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Select
                      label="Tipo na Matriz Documental LOM & RI *"
                      value={formType}
                      onChange={(e) => setFormType(e.target.value as DbLegislativeType)}
                      options={DOCUMENT_MATRIX.map((spec) => ({
                        value: spec.type,
                        label: `[${spec.shortTag}] ${spec.label}`,
                      }))}
                    />
                    <Select
                      label="Situação Inicial *"
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as LegislativeStatus)}
                      options={[
                        { value: "draft", label: "Rascunho Interno" },
                        { value: "protocol_submitted", label: "Protocolado" },
                        { value: "in_commission", label: "Encaminhado às Comissões" },
                        { value: "floor_vote", label: "Pronto para Plenário" },
                        { value: "approved", label: "Aprovado" },
                        { value: "sanctioned", label: "Sancionado / Promulgado" },
                      ]}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Input
                      label="Número / Código *"
                      value={formNumber}
                      onChange={(e) => setFormNumber(e.target.value)}
                      required
                    />
                    <Input
                      label="Ano *"
                      type="number"
                      min={2000}
                      max={2100}
                      value={formYear}
                      onChange={(e) => setFormYear(Number(e.target.value))}
                      required
                    />
                    <Input
                      label="Protocolo (opcional — gera protocolo)"
                      placeholder="Ex.: PROT-2026/089"
                      value={formProtocolNumber}
                      onChange={(e) => setFormProtocolNumber(e.target.value)}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Título da Matéria / Documento *"
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      required
                    />
                    <Input
                      label="Autoria / Órgão Emissor"
                      value={formAuthorship}
                      onChange={(e) => setFormAuthorship(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="font-semibold block mb-1">Ementa / Síntese *</label>
                    <Textarea
                      rows={2}
                      value={formSummary}
                      onChange={(e) => setFormSummary(e.target.value)}
                      required
                    />
                  </div>

                  <div>
                    <label className="font-semibold block mb-1">
                      Texto Integral Articulado / Conteúdo Extraído
                    </label>
                    <Textarea
                      rows={8}
                      value={formContent}
                      onChange={(e) => setFormContent(e.target.value)}
                      placeholder="Texto estruturado a partir do PDF..."
                    />
                  </div>

                  <div>
                    <label className="font-semibold block mb-1">
                      Despacho Sugerido (Presidência / Secretaria)
                    </label>
                    <Textarea
                      rows={2}
                      value={formDispatch}
                      onChange={(e) => setFormDispatch(e.target.value)}
                    />
                  </div>

                  {checklistStates.length > 0 && (
                    <div className="rounded-lg border border-line bg-paper/40 p-3 space-y-2">
                      <div className="font-bold text-ink">
                        Checklist de Anexos & Requisitos Identificados (marque os já presentes no PDF):
                      </div>
                      <div className="space-y-1.5">
                        {checklistStates.map((chk, idx) => (
                          <label key={idx} className="flex items-start gap-2 cursor-pointer text-[11px]">
                            <input
                              type="checkbox"
                              checked={chk.isSatisfied}
                              onChange={() =>
                                setChecklistStates((prev) =>
                                  prev.map((row, rIdx) =>
                                    rIdx === idx ? { ...row, isSatisfied: !row.isSatisfied } : row
                                  )
                                )
                              }
                              className="mt-0.5 accent-[#176B52]"
                            />
                            <span>
                              <strong>{chk.label}</strong>{" "}
                              {chk.legalBasis ? <span className="text-muted">({chk.legalBasis})</span> : null}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-4 pt-1">
                    <label className="flex items-center gap-2 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formIsPublic}
                        onChange={(e) => setFormIsPublic(e.target.checked)}
                        className="accent-[#176B52]"
                      />
                      <span>Publicar no Portal da Transparência</span>
                    </label>
                    <label className="flex items-center gap-2 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formIsFeatured}
                        onChange={(e) => setFormIsFeatured(e.target.checked)}
                        className="accent-[#176B52]"
                      />
                      <span>Destacar na capa do Portal</span>
                    </label>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
                    <Button type="submit" variant="primary" disabled={committing}>
                      {committing
                        ? "Gravando estrutura..."
                        : selected.status === "committed"
                          ? "Atualizar Documento Estruturado"
                          : "Estruturar e Salvar no Sistema"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Histórico de PDFs Importados */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Histórico de PDFs Processados ({ingestions.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {loadingList ? (
              <SkeletonLoader variant="table-row" count={3} />
            ) : ingestions.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted border border-dashed border-line rounded-lg">
                Nenhum PDF foi importado ainda nesta organização. Suba o primeiro arquivo acima.
              </div>
            ) : (
              ingestions.map((ing) => {
                const spec = ing.detected_type ? getDocumentMatrixSpec(ing.detected_type) : null;
                const isActive = selected?.id === ing.id;
                return (
                  <div
                    key={ing.id}
                    className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                      isActive ? "border-green bg-mint/20" : "border-line bg-paper/30"
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold text-ink flex flex-wrap items-center gap-2">
                        <span className="truncate">{ing.file_name}</span>
                        {spec && <Badge variant="blue">{spec.shortTag} · {spec.label}</Badge>}
                        <Badge variant={ing.status === "committed" ? "green" : "amber"}>
                          {ing.status === "committed" ? "Estruturado" : "Aguardando Conferência"}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-muted line-clamp-1">
                        {ing.ai_summary || ing.extracted_payload?.ementa || "Sem resumo"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px]"
                        onClick={() => {
                          setSelected(ing);
                          populateFormFromIngestion(ing);
                        }}
                      >
                        Abrir Conferência
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-red hover:bg-red/10"
                        onClick={() => {
                          setDeleteTarget(ing);
                          setDeleteReason("");
                        }}
                        title="Remover ingestão para Lixeira"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={`Remover Ingestão — ${deleteTarget?.file_name || ""}`}
        description="Se o PDF já originou uma propositura ativa, o arquivo original permanece preservado no cofre."
      >
        <form onSubmit={handleConfirmDeleteIngestion} className="space-y-3 text-xs">
          <Input
            label="Motivo da remoção (opcional)"
            placeholder="Ex.: PDF substituído por versão assinada"
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="danger" disabled={deleting}>
              {deleting ? "Removendo..." : "Confirmar Remoção"}
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
